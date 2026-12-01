import 'server-only';
import { adminDb } from '../firebase-admin';
import { Owner, Bed, Tenant, RentRecord, Timestampish } from '@/types';
import { getCurrentPeriod, tsToMillis } from '@/lib/utils';
import { ACCOUNT_STATUS } from '@/lib/constants/status';
import type {
  DocumentData,
  QueryDocumentSnapshot,
  QuerySnapshot,
} from 'firebase-admin/firestore';

interface StaffDoc {
  id: string;
  name?: string;
  email?: string;
  phone?: string;
  accountStatus?: string;
  permissions?: unknown;
  ratingAgg?: { count?: number; sum?: number };
  deletedAt?: Timestampish | null;
}

export interface AdminStaffSummary {
  uid: string;
  name: string;
  email: string;
  phone: string;
  accountStatus: string;
  permissions: string[];
  ratingAvg: number;
  ratingCount: number;
  deleted: boolean;
}

export interface SuperAdminPgOverview {
  owner: Owner;
  /** Owner doc exists but onboarding never finished (no PG name yet) — e.g. a
   *  fresh sign-up whose doc only holds session fields. */
  setupPending: boolean;
  totalBeds: number;
  occupiedBeds: number;
  paidBeds: number;
  pendingBeds: number;
  totalRevenuePotential: number;
  totalCollected: number;
  totalPending: number;
  tenantsCount: number;
  tenants: Tenant[];
  beds: Bed[];
  records: RentRecord[];
  staff: AdminStaffSummary[];
}

export interface SuperAdminPlatformOverview {
  allPgs: SuperAdminPgOverview[];
  platformTotalPgs: number;
  platformTotalBeds: number;
  platformTotalResidents: number;
  platformTotalVolume: number;
}

/**
 * Server-only super-admin platform overview.
 *
 * Replaces the former client-side `getSuperAdminPlatformOverview()` scan in
 * lib/firestore.ts, which ran unbounded `getDocs()` over every collection from
 * the browser and was gated by a client-exposed secret. This runs via the Admin
 * SDK behind `withAuth({ roles: ['admin'] })`, so authorization is a verified
 * custom claim, not a bundled string.
 *
 * NOTE: still an unbounded scan — acceptable at pilot scale. Past a few dozen
 * PGs this should read a precomputed nightly `metrics/{date}` document instead.
 */
/**
 * Live platform totals via zero-payload `count()` aggregations for paginated
 * platforms (when page 1 already loaded every owner, `getPlatformOverview`
 * derives exact counts directly from `allPgs` instead of querying again).
 *
 * We intentionally do NOT read `metrics/{today}` here: the nightly cron writes
 * that snapshot once at 00:30 IST, which froze `Total PGs` / `Total Beds` /
 * `Active Residents` at stale 00:30 AM numbers all day whenever owners signed up
 * or updated inventory during the day.
 */
async function getPlatformTotalsFromAggregations(): Promise<{
  platformTotalPgs: number;
  platformTotalBeds: number;
  platformTotalResidents: number;
}> {
  const [ownersAgg, bedsAgg, tenantsAgg] = await Promise.all([
    adminDb.collection('owners').where('accountStatus', '==', ACCOUNT_STATUS.ACTIVE).count().get(),
    adminDb.collection('beds').where('deletedAt', '==', null).count().get(),
    adminDb.collection('tenants').where('deletedAt', '==', null).count().get(),
  ]);
  return {
    platformTotalPgs: ownersAgg.data().count,
    platformTotalBeds: bedsAgg.data().count,
    platformTotalResidents: tenantsAgg.data().count,
  };
}

// Owner-doc fields that must never leave the server, even to an admin: the
// single-session id (half of a session hijack) and the encrypted Gmail token.
const OWNER_PRIVATE_FIELDS = ['currentSessionId', 'currentSessionDevice', 'gmail'] as const;

/**
 * Explicit admin DTO for an owner doc. Docs written before onboarding finishes
 * (sessionRegistry creates `owners/{uid}` on first login) lack pgName/name/
 * phone — default them to '' so every consumer can call string methods safely,
 * and flag the entry as `setupPending` for the console to label.
 */
export function toAdminOwner(raw: Record<string, unknown> & { id: string }): { owner: Owner; setupPending: boolean } {
  const rest: Record<string, unknown> = { ...raw };
  for (const k of OWNER_PRIVATE_FIELDS) delete rest[k];
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const owner = {
    ...rest,
    id: raw.id,
    name: str(raw.name),
    pgName: str(raw.pgName),
    phone: str(raw.phone),
    pgAddress: str(raw.pgAddress),
    upiId: str(raw.upiId),
  } as Owner;
  return { owner, setupPending: !owner.pgName.trim() };
}

/**
 * Paginated super-admin overview.
 *
 * Previously this scanned EVERY owner/bed/tenant/staff doc into memory and did
 * O(owners × beds) in-memory joins — an OOM/timeout cliff past a few dozen PGs.
 * Now:
 *  - platform totals come from the precomputed metrics doc (O(1));
 *  - the owners list is PAGINATED (default 50);
 *  - per-PG detail is loaded only for the owners ON THIS PAGE, via targeted
 *    per-owner queries run concurrently — bounded work, no full-collection scan.
 *
 * `cursor` is the last owner id from the previous page (createdAt-desc order).
 */
export async function getPlatformOverview(
  pageSize = 50,
  cursor?: string
): Promise<SuperAdminPlatformOverview & { nextCursor: string | null }> {
  const period = getCurrentPeriod();
  const safeSize = Math.min(Math.max(pageSize, 1), 100);

  // 1. Load a bounded page of owners ordered by document id (`__name__`), which
  //    is always present so NO owner is silently excluded.
  let q = adminDb.collection('owners').orderBy('__name__').limit(safeSize);
  if (cursor) q = q.startAfter(cursor);
  const ownersPage = await q.get();

  const owners = ownersPage.docs.map((d) => toAdminOwner({ ...d.data(), id: d.id }).owner);
  const nextCursor =
    owners.length === safeSize ? owners[owners.length - 1].id : null;
  const hasAllOwnersOnFirstPage = !cursor && nextCursor === null;

  const totalsPromise = hasAllOwnersOnFirstPage
    ? Promise.resolve(null)
    : getPlatformTotalsFromAggregations();

  // 2. For ONLY the owners on this page, load their beds/tenants/records/staff
  //    via per-owner queries in parallel. This is O(pageSize) targeted queries,
  //    not a full-collection scan.
  const [totalsAgg, allPgs] = await Promise.all([
    totalsPromise,
    Promise.all(
      owners.map(async (owner): Promise<SuperAdminPgOverview> => {
      const [bedsSnap, tenantsSnap, recordsSnap, staffSnap] = await Promise.all([
        adminDb.collection('beds').where('ownerId', '==', owner.id).where('deletedAt', '==', null).limit(500).get(),
        adminDb.collection('tenants').where('ownerId', '==', owner.id).where('deletedAt', '==', null).limit(500).get(),
        adminDb.collection('rent_records').where('ownerId', '==', owner.id).where('period', '==', period).limit(500).get(),
        adminDb.collection('staff').where('ownerId', '==', owner.id).limit(50).get(),
      ]);

      const pgBeds = bedsSnap.docs.map((d) => ({ ...d.data(), id: d.id } as Bed));
      const pgTenants = tenantsSnap.docs.map((d) => ({ ...d.data(), id: d.id } as Tenant));
      const pgRecords = recordsSnap.docs.map((d) => ({ ...d.data(), id: d.id } as RentRecord));
      const pgStaff: AdminStaffSummary[] = staffSnap.docs
        .map((d) => ({ ...d.data(), id: d.id } as StaffDoc))
        .map((s) => {
          const agg = s.ratingAgg || { count: 0, sum: 0 };
          const count = agg.count || 0;
          const sum = agg.sum || 0;
          return {
            uid: s.id,
            name: s.name || 'Staff',
            email: s.email || '',
            phone: s.phone || '',
            accountStatus: s.accountStatus || 'active',
            permissions: Array.isArray(s.permissions)
              ? (s.permissions as string[])
              : [],
            ratingAvg: count > 0 ? Math.round((sum / count) * 10) / 10 : 0,
            ratingCount: count,
            deleted: !!s.deletedAt,
          };
        });

    const recordMap = new Map<string, RentRecord>();
    pgRecords.forEach((r) => {
      if (r.bedId) recordMap.set(r.bedId, r);
    });

    let totalCollected = 0;
    let totalPending = 0;
    let paidBeds = 0;
    let pendingBeds = 0;

    pgBeds.forEach((bed) => {
      if (bed.status === 'vacant') return;
      const rec = recordMap.get(bed.id);
      const isPaid = bed.status === 'paid' || rec?.status === 'paid';
      if (isPaid) {
        paidBeds++;
        totalCollected += bed.monthlyRent || 0;
      } else {
        pendingBeds++;
        totalPending += bed.monthlyRent || 0;
      }
    });

    const occupiedBeds = pgBeds.filter((b) => b.status !== 'vacant').length;
    const totalRevenuePotential = pgBeds.reduce((sum, b) => sum + (b.monthlyRent || 0), 0);

    return {
      owner,
      setupPending: !owner.pgName.trim(),
      totalBeds: pgBeds.length,
      occupiedBeds,
      paidBeds,
      pendingBeds,
      totalRevenuePotential,
      totalCollected,
      totalPending,
      tenantsCount: pgTenants.length,
      tenants: pgTenants,
      beds: pgBeds,
      records: pgRecords,
      staff: pgStaff,
    };
    })
    ),
  ]);

  // When page 1 holds every owner on the platform, compute live totals directly
  // from `allPgs` (accurate even for owners missing `accountStatus` and always
  // in sync with PG Directory). When paginated, use the live `count()` totals.
  const totals = totalsAgg ?? {
    platformTotalPgs: allPgs.filter(
      (p) => !p.setupPending && p.owner.accountStatus !== ACCOUNT_STATUS.SUSPENDED
    ).length,
    platformTotalBeds: allPgs.reduce((acc, p) => acc + p.totalBeds, 0),
    platformTotalResidents: allPgs.reduce((acc, p) => acc + p.tenantsCount, 0),
  };

  return {
    allPgs,
    platformTotalPgs: totals.platformTotalPgs,
    platformTotalBeds: totals.platformTotalBeds,
    platformTotalResidents: totals.platformTotalResidents,
    // Volume across the PGs on this page (the full-platform volume isn't
    // precomputed; the HUD shows page volume which is the visible set).
    platformTotalVolume: allPgs.reduce((acc, p) => acc + p.totalRevenuePotential, 0),
    nextCursor,
  };
}

/**
 * On-demand full history for one PG (admin only). Loaded when the admin opens a
 * PG so the platform overview stays light. Read-only — admin sees everything.
 */
export async function getPgAdminDetail(ownerId: string) {
  const [
    ownerSnap,
    recordsSnap,
    depositsSnap,
    expensesSnap,
    ticketsSnap,
    reviewsSnap,
    logsSnap,
  ] = await Promise.all([
    adminDb.collection('owners').doc(ownerId).get(),
    adminDb.collection('rent_records').where('ownerId', '==', ownerId).limit(200).get(),
    adminDb.collection('deposits').where('ownerId', '==', ownerId).limit(200).get(),
    adminDb.collection('expenses').where('ownerId', '==', ownerId).limit(200).get(),
    adminDb.collection('maintenance_tickets').where('ownerId', '==', ownerId).limit(200).get(),
    adminDb.collection('pg_reviews').where('ownerId', '==', ownerId).limit(100).get(),
    adminDb.collection('system_logs').where('ownerId', '==', ownerId).limit(100).get(),
  ]);

  type DocRow = DocumentData & {
    id: string;
    createdAt?: Timestampish;
    period?: string;
  };
  const byCreatedDesc = (a: DocRow, b: DocRow) =>
    tsToMillis(b.createdAt) - tsToMillis(a.createdAt);
  const map = (snap: QuerySnapshot): DocRow[] =>
    snap.docs.map((d: QueryDocumentSnapshot) => ({ ...d.data(), id: d.id }) as DocRow);

  return {
    owner: ownerSnap.exists ? toAdminOwner({ ...ownerSnap.data(), id: ownerSnap.id }).owner : null,
    rentRecords: map(recordsSnap).sort((a, b) => (b.period || '').localeCompare(a.period || '')),
    deposits: map(depositsSnap).sort(byCreatedDesc),
    // Surface soft-deleted expenses too (admin history), flagged.
    expenses: map(expensesSnap).sort(byCreatedDesc),
    maintenance: map(ticketsSnap).sort(byCreatedDesc),
    reviews: map(reviewsSnap).sort(byCreatedDesc),
    logs: map(logsSnap).sort(byCreatedDesc),
  };
}
