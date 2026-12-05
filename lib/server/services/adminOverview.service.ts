import 'server-only';
import { adminDb } from '../firebase-admin';
import type { Owner, Bed, Tenant, RentRecord, Timestampish } from '@/types';
import { getCurrentPeriod, tsToDate } from '@/lib/utils';
import { ACCOUNT_STATUS, BED_STATUS, RENT_STATUS } from '@/lib/constants/status';
import { summaryService } from './summary.service';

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

/**
 * One PG in the admin directory / overview. COUNTS ONLY — the full bed /
 * resident / rent / staff lists are loaded on demand by `getPgAdminDetail`
 * when the admin opens that PG (`/admin/pgs/[ownerId]`).
 */
export interface SuperAdminPgOverview {
  owner: Owner;
  /** Owner doc exists but onboarding never finished (no PG name yet) — e.g. a
   *  fresh sign-up whose doc only holds session fields. */
  setupPending: boolean;
  totalBeds: number;
  /** Non-vacant beds (occupied, guest, maintenance) — same rule as the owner dashboard. */
  occupiedBeds: number;
  vacantBeds: number;
  /** Residents living there now (not deleted, not moved out). */
  tenantsCount: number;
  /** Monthly rent across every bed (₹). */
  totalRevenuePotential: number;
  /** Monthly rent across non-vacant beds (₹). */
  occupiedPotential: number;
  /** This period's rent bills by status. */
  paidRecords: number;
  pendingRecords: number;
}

export interface SuperAdminPlatformOverview {
  allPgs: SuperAdminPgOverview[];
  platformTotalPgs: number;
  platformTotalBeds: number;
  platformOccupiedBeds: number;
  platformTotalResidents: number;
  platformTotalVolume: number;
  /** Billing period the per-PG bill counts refer to (YYYY-MM). */
  period: string;
}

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
  platformOccupiedBeds: number;
  platformTotalResidents: number;
}> {
  const beds = () => adminDb.collection('beds').where('deletedAt', '==', null);
  const liveTenants = () => adminDb.collection('tenants').where('deletedAt', '==', null);
  const [ownersAgg, bedsAgg, vacantAgg, tenantsAgg, movedOutAgg] = await Promise.all([
    adminDb.collection('owners').where('accountStatus', '==', ACCOUNT_STATUS.ACTIVE).count().get(),
    beds().count().get(),
    beds().where('status', '==', BED_STATUS.VACANT).count().get(),
    liveTenants().count().get(),
    liveTenants().where('moveOutDate', '>', '').count().get(),
  ]);
  const platformTotalBeds = bedsAgg.data().count;
  return {
    platformTotalPgs: ownersAgg.data().count,
    platformTotalBeds,
    platformOccupiedBeds: Math.max(0, platformTotalBeds - vacantAgg.data().count),
    // "Active Residents" = living somewhere now (moved-out history excluded).
    platformTotalResidents: Math.max(0, tenantsAgg.data().count - movedOutAgg.data().count),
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
  // A Firestore Timestamp serializes to `{_seconds,…}`, which the browser's date
  // helpers can't read — send the plan end date as ISO for the plan badge.
  const planEnds = tsToDate(raw.subscriptionExpiresAt as Timestampish | null | undefined);
  if (planEnds) owner.subscriptionExpiresAt = planEnds.toISOString();
  else delete owner.subscriptionExpiresAt;
  return { owner, setupPending: !owner.pgName.trim() };
}

/**
 * Per-PG headline numbers from zero-payload COUNT/SUM aggregations (the same
 * `summaryService` the owner dashboard uses — every query is covered by an
 * existing index). ~7 aggregation reads per PG instead of reading every bed,
 * resident, bill and staff doc (the old ~3k-reads-per-load cliff, audit F5).
 */
async function getPgCounts(owner: Owner): Promise<SuperAdminPgOverview> {
  const live = () => adminDb.collection('tenants').where('ownerId', '==', owner.id).where('deletedAt', '==', null);
  const [summary, tenantsAgg, movedOutAgg] = await Promise.all([
    summaryService.getOwnerSummary(owner.id),
    live().count().get(),
    // Moved out = has a move-out date (same rule as the PG page's resident list).
    live().where('moveOutDate', '>', '').count().get(),
  ]);
  return {
    owner,
    setupPending: !owner.pgName.trim(),
    totalBeds: summary.totalBeds,
    occupiedBeds: summary.occupiedBeds,
    vacantBeds: summary.vacantBeds,
    tenantsCount: Math.max(0, tenantsAgg.data().count - movedOutAgg.data().count),
    totalRevenuePotential: summary.monthlyPotential,
    occupiedPotential: summary.occupiedPotential,
    paidRecords: summary.paidRecords,
    pendingRecords: summary.pendingRecords,
  };
}

/**
 * Paginated super-admin overview (Overview page + PG directory).
 *
 *  - the owners list is PAGINATED by document id (default 50, max 100);
 *  - each PG on the page gets COUNTS via aggregations (no list reads);
 *  - platform totals come from live `count()` aggregations, or straight from
 *    `allPgs` when page 1 already holds every owner.
 *
 * `cursor` is the last owner id from the previous page (`__name__` order).
 */
export async function getPlatformOverview(
  pageSize = 50,
  cursor?: string
): Promise<SuperAdminPlatformOverview & { nextCursor: string | null }> {
  const safeSize = Math.min(Math.max(Number.isFinite(pageSize) ? Math.floor(pageSize) : 50, 1), 100);

  // 1. Load a bounded page of owners ordered by document id (`__name__`), which
  //    is always present so NO owner is silently excluded.
  let q = adminDb.collection('owners').orderBy('__name__').limit(safeSize);
  if (cursor) q = q.startAfter(cursor);
  const ownersPage = await q.get();

  const owners = ownersPage.docs.map((d) => toAdminOwner({ ...d.data(), id: d.id }).owner);
  const nextCursor = owners.length === safeSize ? owners[owners.length - 1].id : null;
  const hasAllOwnersOnFirstPage = !cursor && nextCursor === null;

  // 2. Counts for ONLY the owners on this page (bounded, concurrent).
  const [totalsAgg, allPgs] = await Promise.all([
    hasAllOwnersOnFirstPage ? Promise.resolve(null) : getPlatformTotalsFromAggregations(),
    Promise.all(owners.map(getPgCounts)),
  ]);

  // When page 1 holds every owner on the platform, compute live totals directly
  // from `allPgs` (accurate even for owners missing `accountStatus` and always
  // in sync with the PG directory). When paginated, use the live `count()` totals.
  const totals = totalsAgg ?? {
    platformTotalPgs: allPgs.filter(
      (p) => !p.setupPending && p.owner.accountStatus !== ACCOUNT_STATUS.SUSPENDED
    ).length,
    platformTotalBeds: allPgs.reduce((acc, p) => acc + p.totalBeds, 0),
    platformOccupiedBeds: allPgs.reduce((acc, p) => acc + p.occupiedBeds, 0),
    platformTotalResidents: allPgs.reduce((acc, p) => acc + p.tenantsCount, 0),
  };

  return {
    allPgs,
    ...totals,
    // Volume across the PGs on this page (the full-platform volume isn't
    // precomputed; the HUD shows page volume which is the visible set).
    platformTotalVolume: allPgs.reduce((acc, p) => acc + p.totalRevenuePotential, 0),
    period: getCurrentPeriod(),
    nextCursor,
  };
}

/* ------------------------------------------------------------------------ */
/* Per-PG detail (`/admin/pgs/[ownerId]`)                                    */
/* ------------------------------------------------------------------------ */

/** Bed status for the occupancy matrix: resident-held beds show this month's rent state. */
export type AdminBedDisplayStatus = 'paid' | 'pending' | 'verify' | 'occupied' | 'guest' | 'maintenance' | 'vacant';

export interface AdminPgBed {
  id: string;
  bedLabel: string;
  roomNumber: string;
  status: string;
  displayStatus: AdminBedDisplayStatus;
  monthlyRent: number;
  tenantName: string;
}

export type AdminRentState = 'paid' | 'pending' | 'verify' | 'none';

/** A resident row on the PG detail page — explicit DTO (no phoneLast4, no raw doc). */
export interface AdminPgResident {
  id: string;
  name: string;
  /** Masked: first 4 digits only, so the last-4 portal PIN never leaves the server. */
  phoneMasked: string;
  bedLabel: string;
  roomNumber: string;
  monthlyRent: number;
  moveInDate: string;
  moveOutDate: string;
  status: 'current' | 'moved_out';
  accountStatus: 'active' | 'suspended';
  rentStatus: AdminRentState;
  /** Resident pass token so the admin can re-share the /t link (owner can too). */
  portalToken: string | null;
}

export interface AdminPgDetail {
  owner: Owner | null;
  setupPending: boolean;
  period: string;
  summary: {
    totalBeds: number;
    occupiedBeds: number;
    vacantBeds: number;
    paidBeds: number;
    pendingBeds: number;
    totalRevenuePotential: number;
    totalCollected: number;
    totalPending: number;
    currentResidents: number;
    movedOutResidents: number;
  };
  /** Lists are windowed at 500 rows; true when the window is full. */
  bedsCapped: boolean;
  beds: AdminPgBed[];
  residents: AdminPgResident[];
  staff: AdminStaffSummary[];
  history: {
    rentRecords: number;
    deposits: number;
    expenses: number;
    expensesRemoved: number;
    maintenance: number;
    reviews: number;
    logs: number;
  };
}

const LIST_WINDOW = 500;

/** First 4 digits + bullets — never the last 4 (that's the resident portal PIN). */
export function maskPhoneForAdmin(raw: unknown): string {
  const digits = typeof raw === 'string' ? raw.replace(/\D/g, '').slice(-10) : '';
  if (digits.length < 6) return '••••••';
  return `${digits.slice(0, 4)}${'•'.repeat(digits.length - 4)}`;
}

function toStaffSummary(s: StaffDoc): AdminStaffSummary {
  const agg = s.ratingAgg || { count: 0, sum: 0 };
  const count = agg.count || 0;
  const sum = agg.sum || 0;
  return {
    uid: s.id,
    name: s.name || 'Staff',
    email: s.email || '',
    phone: s.phone || '',
    accountStatus: s.accountStatus || 'active',
    permissions: Array.isArray(s.permissions) ? (s.permissions as string[]) : [],
    ratingAvg: count > 0 ? Math.round((sum / count) * 10) / 10 : 0,
    ratingCount: count,
    deleted: !!s.deletedAt,
  };
}

const EMPTY_SUMMARY: AdminPgDetail['summary'] = {
  totalBeds: 0,
  occupiedBeds: 0,
  vacantBeds: 0,
  paidBeds: 0,
  pendingBeds: 0,
  totalRevenuePotential: 0,
  totalCollected: 0,
  totalPending: 0,
  currentResidents: 0,
  movedOutResidents: 0,
};

/**
 * Full detail for ONE PG (admin only), loaded when the admin opens it: beds,
 * residents (current + moved out) with this month's rent state, staff, and
 * history counts. Read-only — mutations go through /api/admin/manage,
 * /api/admin/features and /api/admin/accounts.
 */
export async function getPgAdminDetail(ownerId: string): Promise<AdminPgDetail> {
  const period = getCurrentPeriod();
  const col = (name: string) => adminDb.collection(name);
  const byOwner = (name: string) => col(name).where('ownerId', '==', ownerId);

  const ownerSnap = await col('owners').doc(ownerId).get();
  if (!ownerSnap.exists) {
    return {
      owner: null,
      setupPending: false,
      period,
      summary: EMPTY_SUMMARY,
      bedsCapped: false,
      beds: [],
      residents: [],
      staff: [],
      history: { rentRecords: 0, deposits: 0, expenses: 0, expensesRemoved: 0, maintenance: 0, reviews: 0, logs: 0 },
    };
  }

  const [
    bedsSnap,
    tenantsSnap,
    periodSnap,
    staffSnap,
    expensesSnap,
    rentAgg,
    depositsAgg,
    maintenanceAgg,
    reviewsAgg,
    logsAgg,
  ] = await Promise.all([
    byOwner('beds').where('deletedAt', '==', null).limit(LIST_WINDOW).get(),
    byOwner('tenants').where('deletedAt', '==', null).limit(LIST_WINDOW).get(),
    byOwner('rent_records').where('period', '==', period).limit(LIST_WINDOW).get(),
    byOwner('staff').limit(50).get(),
    // Only the soft-delete marker is needed to split active vs removed.
    byOwner('expenses').select('deletedAt').limit(LIST_WINDOW).get(),
    byOwner('rent_records').count().get(),
    byOwner('deposits').count().get(),
    byOwner('maintenance_tickets').count().get(),
    byOwner('pg_reviews').count().get(),
    byOwner('system_logs').count().get(),
  ]);

  const { owner, setupPending } = toAdminOwner({ ...ownerSnap.data(), id: ownerSnap.id });
  const beds = bedsSnap.docs.map((d) => ({ ...d.data(), id: d.id }) as Bed);
  const tenants = tenantsSnap.docs.map((d) => ({ ...d.data(), id: d.id }) as Tenant);
  const records = periodSnap.docs.map((d) => ({ ...d.data(), id: d.id }) as RentRecord);

  // Rent records link to the RESIDENT (AGENTS §6): resolve a bed's bill via
  // `bed.tenantId`, never `record.bedId` (not reliable after a bed move).
  const recordByTenant = new Map<string, RentRecord>();
  records.forEach((r) => {
    if (r.tenantId && r.status !== RENT_STATUS.CANCELLED) recordByTenant.set(r.tenantId, r);
  });
  const rentStateOf = (tenantId?: string | null): AdminRentState => {
    const rec = tenantId ? recordByTenant.get(tenantId) : undefined;
    if (!rec) return 'none';
    if (rec.status === RENT_STATUS.PAID) return 'paid';
    if (rec.status === RENT_STATUS.VERIFY) return 'verify';
    return 'pending';
  };

  let totalCollected = 0;
  let totalPending = 0;
  let paidBeds = 0;
  let pendingBeds = 0;
  const bedRentById = new Map<string, number>();

  const bedRows: AdminPgBed[] = beds.map((bed) => {
    const rent = bed.monthlyRent || 0;
    bedRentById.set(bed.id, rent);
    let displayStatus: AdminBedDisplayStatus =
      bed.status === BED_STATUS.VACANT
        ? 'vacant'
        : bed.status === BED_STATUS.GUEST
          ? 'guest'
          : bed.status === BED_STATUS.MAINTENANCE
            ? 'maintenance'
            : 'occupied';
    // Only beds held by a resident owe rent — not vacant, maintenance, or
    // short-stay guest beds (guests are billed separately).
    if (bed.status === BED_STATUS.OCCUPIED && bed.tenantId) {
      const state = rentStateOf(bed.tenantId);
      if (state === 'paid') {
        paidBeds++;
        totalCollected += rent;
        displayStatus = 'paid';
      } else {
        pendingBeds++;
        totalPending += rent;
        displayStatus = state === 'verify' ? 'verify' : 'pending';
      }
    }
    return {
      id: bed.id,
      bedLabel: bed.bedLabel || '',
      roomNumber: bed.roomNumber || '',
      status: bed.status,
      displayStatus,
      monthlyRent: rent,
      tenantName: bed.status === BED_STATUS.VACANT ? '' : bed.tenantName || '',
    };
  });

  const residents: AdminPgResident[] = tenants
    .map((t): AdminPgResident => ({
      id: t.id,
      name: t.name || 'Resident',
      phoneMasked: maskPhoneForAdmin(t.phone),
      bedLabel: t.bedLabel || '',
      roomNumber: t.roomNumber || '',
      // Tenant docs rarely store rent — it lives on the bed.
      monthlyRent: t.monthlyRent ?? bedRentById.get(t.bedId) ?? 0,
      moveInDate: t.moveInDate || '',
      moveOutDate: t.moveOutDate || '',
      status: t.moveOutDate ? 'moved_out' : 'current',
      accountStatus: t.accountStatus === ACCOUNT_STATUS.SUSPENDED ? 'suspended' : 'active',
      rentStatus: t.moveOutDate ? 'none' : rentStateOf(t.id),
      portalToken: !t.moveOutDate && typeof t.token === 'string' && t.token ? t.token : null,
    }))
    // Current residents first, then by name.
    .sort((a, b) =>
      a.status === b.status ? a.name.localeCompare(b.name) : a.status === 'current' ? -1 : 1
    );

  const currentResidents = residents.filter((r) => r.status === 'current').length;
  const vacantBeds = beds.filter((b) => b.status === BED_STATUS.VACANT).length;
  const expensesRemoved = expensesSnap.docs.filter((d) => !!d.data().deletedAt).length;

  return {
    owner,
    setupPending,
    period,
    summary: {
      totalBeds: beds.length,
      // Occupied = a resident or guest is in it (maintenance beds are neither) —
      // same rule as the owner summary, so directory and detail agree.
      occupiedBeds: beds.filter((b) => b.status === BED_STATUS.OCCUPIED || b.status === BED_STATUS.GUEST).length,
      vacantBeds,
      paidBeds,
      pendingBeds,
      totalRevenuePotential: beds.reduce((sum, b) => sum + (b.monthlyRent || 0), 0),
      totalCollected,
      totalPending,
      currentResidents,
      movedOutResidents: residents.length - currentResidents,
    },
    bedsCapped: beds.length >= LIST_WINDOW,
    beds: bedRows,
    residents,
    staff: staffSnap.docs.map((d) => toStaffSummary({ ...d.data(), id: d.id } as StaffDoc)),
    history: {
      rentRecords: rentAgg.data().count,
      deposits: depositsAgg.data().count,
      expenses: expensesSnap.docs.length - expensesRemoved,
      expensesRemoved,
      maintenance: maintenanceAgg.data().count,
      reviews: reviewsAgg.data().count,
      logs: logsAgg.data().count,
    },
  };
}
