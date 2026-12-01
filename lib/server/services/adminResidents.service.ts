import 'server-only';
import { adminDb } from '../firebase-admin';
import { AppError } from '../api/withErrorHandler';
import { ACCOUNT_STATUS } from '@/lib/constants/status';
import { maskPhoneForAdmin } from './adminOverview.service';
import type { DocumentData, DocumentReference, Query, QueryDocumentSnapshot } from 'firebase-admin/firestore';

/**
 * Platform-wide residents for the admin console (`/admin/residents`).
 *
 * Every query here is served by Firestore's automatic SINGLE-FIELD indexes —
 * no composite index is needed:
 *  - browse:  `orderBy('__name__')` + `startAfter(cursor)` (optionally after a
 *             `deletedAt == null` equality), like the admin owners listing;
 *  - phone:   exact `phone ==` equality (stored as 10 canonical digits);
 *  - name:    prefix range on `name` (`>= q`, `< q + `), case variants.
 * PG / property names are resolved with ONE batched `getAll` per collection.
 */

export type AdminResidentStatus = 'current' | 'moved_out' | 'deleted';
export type AdminResidentStatusFilter = 'all' | AdminResidentStatus;

/** Explicit DTO — never the raw tenant doc, never `token` / `phoneLast4` / full phone. */
export interface AdminResidentRow {
  id: string;
  name: string;
  /** First 4 digits only (the last 4 are the resident's portal PIN). */
  phoneMasked: string;
  ownerId: string;
  /** PG (owner) name, '' when the owner doc is missing or not onboarded. */
  pgName: string;
  /** Property name when the stay is in a secondary property of that owner. */
  propertyName: string;
  roomNumber: string;
  bedLabel: string;
  moveInDate: string;
  moveOutDate: string;
  status: AdminResidentStatus;
  accountStatus: 'active' | 'suspended';
}

export interface AdminResidentsPage {
  residents: AdminResidentRow[];
  /** Browse mode only: pass back as `cursor` for the next page. */
  nextCursor: string | null;
  mode: 'browse' | 'phone' | 'name';
  /** Search modes are capped at SEARCH_CAP rows; true when more may exist. */
  truncated: boolean;
}

export const RESIDENT_SEARCH_CAP = 50;
const SCAN_BATCH = 100;
/** Max tenant docs read by one browse request (bounds cost when a filter is sparse). */
const SCAN_BUDGET = 400;

/** Classify a free-text query: a phone search, a name search, or browse (empty). */
export function parseResidentQuery(
  raw: string | undefined | null
): { mode: 'browse' } | { mode: 'phone'; phone: string } | { mode: 'name'; name: string } {
  const q = (raw || '').trim();
  if (!q) return { mode: 'browse' };
  // Anything made only of digits / phone punctuation is a phone search.
  if (/^[+\d\s()-]+$/.test(q)) {
    let digits = q.replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
    else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    if (digits.length !== 10) {
      throw new AppError(400, 'Enter the full 10-digit mobile number to search by phone.');
    }
    return { mode: 'phone', phone: digits };
  }
  if (q.length < 2) throw new AppError(400, 'Type at least 2 letters of the resident’s name.');
  return { mode: 'name', name: q.slice(0, 60) };
}

function statusOf(d: DocumentData): AdminResidentStatus {
  if (d.deletedAt) return 'deleted';
  if (d.moveOutDate) return 'moved_out';
  return 'current';
}

function matchesFilter(d: DocumentData, filter: AdminResidentStatusFilter): boolean {
  return filter === 'all' || statusOf(d) === filter;
}

/** Prefix variants so "riya", "Riya" and "RIYA" all find "Riya Sharma". */
function nameVariants(name: string): string[] {
  const lower = name.toLowerCase();
  const title = lower.replace(/(^|\s)(\S)/g, (_m, sp: string, ch: string) => `${sp}${ch.toUpperCase()}`);
  return Array.from(new Set([name, title, lower, name.toUpperCase()]));
}

async function resolveNames(docs: QueryDocumentSnapshot[]): Promise<{
  pgNames: Map<string, string>;
  propertyNames: Map<string, string>;
}> {
  const ownerIds = new Set<string>();
  const propertyIds = new Set<string>();
  for (const doc of docs) {
    const d = doc.data();
    if (typeof d.ownerId === 'string' && d.ownerId) ownerIds.add(d.ownerId);
    // The primary property's id equals the owner's uid — its name IS the PG name.
    if (typeof d.propertyId === 'string' && d.propertyId && d.propertyId !== d.ownerId) {
      propertyIds.add(d.propertyId);
    }
  }

  const fetchNames = async (collection: string, ids: Set<string>) => {
    const out = new Map<string, string>();
    if (ids.size === 0) return out;
    const refs: DocumentReference[] = Array.from(ids).map((id) => adminDb.collection(collection).doc(id));
    const snaps = await adminDb.getAll(...refs, { fieldMask: ['pgName'] });
    for (const snap of snaps) {
      const name = snap.exists ? snap.data()?.pgName : undefined;
      out.set(snap.id, typeof name === 'string' ? name.trim() : '');
    }
    return out;
  };

  const [pgNames, propertyNames] = await Promise.all([
    fetchNames('owners', ownerIds),
    fetchNames('properties', propertyIds),
  ]);
  return { pgNames, propertyNames };
}

function toRow(
  doc: QueryDocumentSnapshot,
  names: { pgNames: Map<string, string>; propertyNames: Map<string, string> }
): AdminResidentRow {
  const d = doc.data();
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const ownerId = str(d.ownerId);
  const propertyId = str(d.propertyId);
  return {
    id: doc.id,
    name: str(d.name) || 'Resident',
    phoneMasked: maskPhoneForAdmin(d.phone),
    ownerId,
    pgName: names.pgNames.get(ownerId) || '',
    propertyName: propertyId && propertyId !== ownerId ? names.propertyNames.get(propertyId) || '' : '',
    roomNumber: str(d.roomNumber),
    bedLabel: str(d.bedLabel),
    moveInDate: str(d.moveInDate),
    moveOutDate: str(d.moveOutDate),
    status: statusOf(d),
    accountStatus: d.accountStatus === ACCOUNT_STATUS.SUSPENDED ? 'suspended' : 'active',
  };
}

/** Browse every resident in document-id order, filtering by status in memory. */
async function browse(
  filter: AdminResidentStatusFilter,
  pageSize: number,
  cursor?: string
): Promise<{ docs: QueryDocumentSnapshot[]; nextCursor: string | null }> {
  const tenants = adminDb.collection('tenants');
  // Current + moved-out residents both keep `deletedAt: null`; narrowing on it
  // skips deleted rows server-side (equality + `__name__` → single-field index).
  const base: Query =
    filter === 'current' || filter === 'moved_out' ? tenants.where('deletedAt', '==', null) : tenants;
  // Dense filters (most docs match) read one page at a time; sparse ones
  // (moved out / deleted) scan bigger batches within SCAN_BUDGET.
  const batchSize = filter === 'all' || filter === 'current' ? pageSize : SCAN_BATCH;

  const out: QueryDocumentSnapshot[] = [];
  let after = cursor;
  let scanned = 0;
  let exhausted = false;

  while (out.length < pageSize && scanned < SCAN_BUDGET) {
    let q = base.orderBy('__name__').limit(batchSize);
    if (after) q = q.startAfter(after);
    const snap = await q.get();
    const docs = snap.docs;
    let consumed = 0;
    for (const doc of docs) {
      consumed++;
      scanned++;
      after = doc.id;
      if (matchesFilter(doc.data(), filter)) {
        out.push(doc);
        if (out.length >= pageSize) break;
      }
    }
    if (docs.length < batchSize && consumed === docs.length) {
      exhausted = true;
      break;
    }
  }

  return { docs: out, nextCursor: exhausted ? null : after ?? null };
}

export async function listAdminResidents(params: {
  query?: string | null;
  status?: AdminResidentStatusFilter;
  cursor?: string | null;
  pageSize?: number;
}): Promise<AdminResidentsPage> {
  const status = params.status ?? 'all';
  const pageSize = Math.min(Math.max(Math.floor(params.pageSize ?? 30) || 30, 1), 100);
  const parsed = parseResidentQuery(params.query);

  let docs: QueryDocumentSnapshot[];
  let nextCursor: string | null = null;
  let truncated = false;

  if (parsed.mode === 'phone') {
    const snap = await adminDb
      .collection('tenants')
      .where('phone', '==', parsed.phone)
      .limit(RESIDENT_SEARCH_CAP + 1)
      .get();
    truncated = snap.docs.length > RESIDENT_SEARCH_CAP;
    docs = snap.docs.slice(0, RESIDENT_SEARCH_CAP).filter((d) => matchesFilter(d.data(), status));
  } else if (parsed.mode === 'name') {
    const snaps = await Promise.all(
      nameVariants(parsed.name).map((v) =>
        adminDb
          .collection('tenants')
          .where('name', '>=', v)
          .where('name', '<', `${v}`)
          .orderBy('name')
          .limit(RESIDENT_SEARCH_CAP + 1)
          .get()
      )
    );
    const byId = new Map<string, QueryDocumentSnapshot>();
    for (const snap of snaps) {
      if (snap.docs.length > RESIDENT_SEARCH_CAP) truncated = true;
      for (const doc of snap.docs) byId.set(doc.id, doc);
    }
    const matched = Array.from(byId.values())
      .filter((d) => matchesFilter(d.data(), status))
      .sort((a, b) => String(a.data().name || '').localeCompare(String(b.data().name || '')));
    if (matched.length > RESIDENT_SEARCH_CAP) truncated = true;
    docs = matched.slice(0, RESIDENT_SEARCH_CAP);
  } else {
    const page = await browse(status, pageSize, params.cursor || undefined);
    docs = page.docs;
    nextCursor = page.nextCursor;
  }

  const names = await resolveNames(docs);
  return {
    residents: docs.map((d) => toRow(d, names)),
    nextCursor,
    mode: parsed.mode,
    truncated,
  };
}
