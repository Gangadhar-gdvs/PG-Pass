/**
 * Demo-data seeder — builds the dataset in seed/data/* THROUGH THE PRODUCTION
 * SERVICES (lib/server/services/*), the same code every API route calls: same
 * validation, transactions, quotas, receipts, audit logs, events and in-app
 * notifications. Nothing here is imported by the app.
 *
 * Seed-only steps (things a real person does outside the app), all marked SEED-ONLY:
 *   1. creating Firebase Auth logins with one known demo password;
 *   2. making the first super admin — exactly what scripts/bootstrapAdmin.ts does;
 *   3. "time travel" for plan dates: moving a plan's end date into the past to
 *      reach the grace / downgraded states, then running the REAL nightly expiry
 *      job (subscriptionsService.runExpiryJob) which sends the reminders and
 *      downgrades exactly as production does;
 *   4. wiping the PREVIOUS demo seed (only these demo accounts' data).
 */
import { adminAuth, adminDb } from '@/lib/server/firebase-admin';
import { Timestamp } from 'firebase-admin/firestore';
import { ownersService } from '@/lib/server/services/owners.service';
import { propertiesService } from '@/lib/server/services/properties.service';
import { bedsService } from '@/lib/server/services/beds.service';
import { tenantsService } from '@/lib/server/services/tenants.service';
import { rentService } from '@/lib/server/services/rent.service';
import { depositsService } from '@/lib/server/services/deposits.service';
import { expensesService } from '@/lib/server/services/expenses.service';
import { maintenanceService } from '@/lib/server/services/maintenance.service';
import { noticesService } from '@/lib/server/services/notices.service';
import { visitorsService } from '@/lib/server/services/visitors.service';
import { guestsService } from '@/lib/server/services/guests.service';
import { tasksService } from '@/lib/server/services/tasks.service';
import { assetsService } from '@/lib/server/services/assets.service';
import { staffService } from '@/lib/server/services/staff.service';
import { reviewsService } from '@/lib/server/services/reviews.service';
import { supportService } from '@/lib/server/services/support.service';
import { adminUsersService } from '@/lib/server/services/adminUsers.service';
import { adminAccountsService } from '@/lib/server/services/adminAccounts.service';
import { adminPgService } from '@/lib/server/services/adminPg.service';
import { subscriptionsService } from '@/lib/server/services/subscriptions.service';
import { joinRequestsService } from '@/lib/server/services/joinRequests.service';
import { residentsService } from '@/lib/server/services/residents.service';
import { utilitiesService } from '@/lib/server/services/utilities.service';
import { messMenuService } from '@/lib/server/services/messMenu.service';
import { houseRulesService } from '@/lib/server/services/houseRules.service';
import { accountDeletionService } from '@/lib/server/services/accountDeletion.service';
import { recordClientLog } from '@/lib/server/services/systemLogs.service';
import { DEFAULT_SELECTED } from '@/lib/houseRules';
import { currentPeriodIST, rentDueDate, shiftPeriodBy, todayIST } from '@/lib/utils';
import { runPool } from '@/lib/server/jobs/pool';
import type { CreateTenantInput } from '@/lib/server/services/tenants.service';

import { OWNERS, PGS } from './data/owners';
import { STAFF, TASKS, VISITORS, GUESTS } from './data/staff';
import { ADMINS, CLIENT_ERRORS } from './data/admins';
import { RESIDENTS, STAYS, TECH_PARK_STAYS, FAIZAN_STAYS, VIKRAM_STAYS, JOIN_REQUESTS, TICKETS, REVIEWS, STAFF_RATINGS } from './data/residents';
import { strongPassword, utr } from './data/contact';
import type { OwnerSpec, PgKey, PgSpec, StaySpec } from './data/types';
import { verifyIsolation, type Check } from './verify';

const DAY = 86_400_000;
type Log = (msg: string) => void;

// ---------------------------------------------------------------- context

interface StayRef {
  spec: StaySpec;
  tenantId: string;
  token: string;
  ownerId: string;
}

const ctx = {
  ownerUid: new Map<string, string>(),
  pgId: new Map<PgKey, string>(),
  staffUid: new Map<string, string>(),
  residentUid: new Map<string, string>(),
  adminUid: new Map<string, string>(),
  stays: new Map<string, StayRef>(), // `${pg}|${bed}|${name}`
  /** uid → this run's password (unique per account unless the data says otherwise). */
  password: new Map<string, string>(),
};

const pgSpec = (k: PgKey) => PGS.find((p) => p.key === k)!;
const ownerOf = (k: PgKey) => OWNERS.find((o) => o.key === pgSpec(k).owner)!;
const bedId = (pg: PgKey, label: string) => {
  const room = label.split('-').slice(0, -1).join('-');
  const bed = label;
  return `${ctx.pgId.get(pg)}_${room}_${bed}`.replace(/[\s/]/g, '-');
};
const stayKey = (s: { pg: PgKey; bed: string; name: string }) => `${s.pg}|${s.bed}|${s.name}`;
const findStay = (pg: PgKey, bed: string) => [...ctx.stays.values()].find((s) => s.spec.pg === pg && s.spec.bed === bed && !s.spec.movedOut && !s.spec.removed);

const rupees = (r: number) => Math.round(r * 100);
const pad2 = (n: number) => String(n).padStart(2, '0');
const today = () => todayIST();
const isoDaysAgo = (d: number) => todayIST(Date.now() - d * DAY);
const monthEnd = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return `${period}-${pad2(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
};

/** Business move-in date for "N months ago on day D" — never in the future for past/current months. */
function moveInDateOf(s: StaySpec): string {
  const period = shiftPeriodBy(currentPeriodIST(), -s.monthsAgo);
  const date = `${period}-${pad2(Math.min(s.moveInDay, 28))}`;
  return s.monthsAgo >= 0 && date > today() ? today() : date;
}

/** Retry a transactional call that lost a contention race (ABORTED). */
async function retry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e: unknown) {
      const code = (e as { code?: unknown })?.code;
      const transient = code === 10 || code === 4 || code === 14 || code === 'aborted' || code === 'ABORTED' || /delete failed|deadline|unavailable/i.test(String((e as Error)?.message));
      if (i >= tries || !transient) throw e;
      await new Promise((r) => setTimeout(r, 150 * i));
    }
  }
}

// ---------------------------------------------------------------- SEED-ONLY: wipe the previous demo seed

/** Server-only record of the accounts the last seed created (job_runs is never client-readable or backed up). */
const MANIFEST_ID = 'demo_seed';
async function writeManifest() {
  await adminDb.collection('job_runs').doc(MANIFEST_ID).set({
    id: MANIFEST_ID,
    owners: [...ctx.ownerUid.values()],
    people: [...ctx.password.keys()],
    updatedAt: Timestamp.now(),
  });
}

const OWNER_SCOPED = [
  'properties', 'beds', 'tenants', 'rent_records', 'deposits', 'expenses', 'utility_bills', 'maintenance_tickets', 'notices',
  'staff_tasks', 'visitors', 'guest_stays', 'assets', 'movein_photos', 'pg_reviews', 'property_photos', 'staff_ratings', 'staff',
  'join_requests', 'subscription_requests', 'owner_notifications', 'notifications', 'audit_logs', 'system_logs', 'utr_claims',
  'house_rules', 'mess_menus', 'portal_tokens',
];

/** Collections whose docs carry sub-collections (deleted recursively). */
const WITH_SUBCOLLECTIONS = new Set(['join_requests']);

async function deleteWhere(col: string, field: string, values: string[]): Promise<number> {
  let n = 0;
  for (let i = 0; i < values.length; i += 10) {
    for (;;) {
      const snap = await adminDb.collection(col).where(field, 'in', values.slice(i, i + 10)).limit(300).get();
      if (snap.empty) break;
      if (WITH_SUBCOLLECTIONS.has(col)) {
        for (const d of snap.docs) await retry(() => adminDb.recursiveDelete(d.ref), 5);
      } else {
        // One atomic batch per page — reliable even on a busy emulator / project.
        const batch = adminDb.batch();
        snap.docs.forEach((d) => batch.delete(d.ref));
        await retry(() => batch.commit(), 5);
      }
      n += snap.size;
      if (snap.size < 300) break;
    }
  }
  return n;
}

export async function wipePreviousSeed(log: Log): Promise<void> {
  // Previous demo accounts are found by id AND by email, so a dataset change
  // (new ids) never strands the old accounts.
  // Only accounts THIS seed created: an email match counts only if its uid is
  // a seed uid or listed in the previous run's manifest.
  const manifestPre = (await adminDb.collection('job_runs').doc(MANIFEST_ID).get()).data() as { owners?: string[]; people?: string[] } | undefined;
  const seedUids = new Set([
    ...OWNERS.map((o) => o.uid),
    ...RESIDENTS.map((r) => r.uid),
    ...ADMINS.map((a) => a.uid),
    ...(manifestPre?.owners ?? []),
    ...(manifestPre?.people ?? []),
  ]);
  const byEmail = async (emails: string[]) =>
    (await Promise.all(emails.map((e) => adminAuth.getUserByEmail(e).then((u) => u.uid, () => null)))).filter(
      (u): u is string => !!u && seedUids.has(u)
    );
  // Plus every account the previous run recorded in its manifest.
  const manifest = (await adminDb.collection('job_runs').doc(MANIFEST_ID).get()).data() as { owners?: string[]; people?: string[] } | undefined;
  const owners = Array.from(new Set([...OWNERS.map((o) => o.uid), ...(manifest?.owners ?? []), ...(await byEmail(OWNERS.map((o) => o.email)))]));
  const extraPeople = [...(manifest?.people ?? []), ...(await byEmail([...RESIDENTS.map((r) => r.email), ...ADMINS.map((a) => a.email)]))];
  const staffUids: string[] = [];
  for (let i = 0; i < owners.length; i += 10) {
    const snap = await adminDb.collection('staff').where('ownerId', 'in', owners.slice(i, i + 10)).get();
    staffUids.push(...snap.docs.map((d) => d.id));
  }
  const people = Array.from(new Set([...owners, ...staffUids, ...RESIDENTS.map((r) => r.uid), ...ADMINS.map((a) => a.uid), ...extraPeople]));
  const residentUids = Array.from(new Set([...RESIDENTS.map((r) => r.uid), ...extraPeople]));
  let n = 0;
  for (const col of OWNER_SCOPED) n += await deleteWhere(col, 'ownerId', owners);
  n += await deleteWhere('notifications', 'recipientUid', people);
  n += await deleteWhere('join_requests', 'residentId', residentUids);
  n += await deleteWhere('audit_logs', 'actorUid', people);
  n += await deleteWhere('system_logs', 'actorUid', people);
  n += await deleteWhere('admin_notifications', 'relatedOwnerId', owners);
  // Browser-error logs are folded per error per hour (shared with real users'
  // identical errors), so they are never deleted here — the 90-day log
  // retention clears them.
  for (const p of [...owners.map((u) => `owners/${u}`), ...owners.map((u) => `support_threads/${u}`), ...people.map((u) => `residents/${u}`), ...people.map((u) => `admin_users/${u}`), ...staffUids.map((u) => `staff/${u}`)]) {
    await retry(() => adminDb.recursiveDelete(adminDb.doc(p)), 5);
  }
  // Wardens get random uids from the invite service: an email match counts only
  // if it is a warden of a seed owner or listed in the manifest.
  for (const e of STAFF.map((s) => s.email)) {
    const u = await adminAuth.getUserByEmail(e).catch(() => null);
    if (u && (seedUids.has(u.uid) || staffUids.includes(u.uid))) staffUids.push(u.uid);
  }
  await Promise.all([...people, ...staffUids].map((uid) => adminAuth.deleteUser(uid).catch(() => {})));
  log(`wiped the previous demo seed (${n} docs, ${people.length} accounts)`);
}

// ---------------------------------------------------------------- SEED-ONLY: logins

async function createLogin(uid: string, email: string, name: string, password = strongPassword()) {
  ctx.password.set(uid, password);
  await adminAuth.createUser({ uid, email, password, displayName: name, emailVerified: true });
}

// ---------------------------------------------------------------- admins

async function seedAdmins(log: Log) {
  const sup = ADMINS.find((a) => a.role === 'super')!;
  await createLogin(sup.uid, sup.email, sup.name);
  // SEED-ONLY: the first super admin, exactly as scripts/bootstrapAdmin.ts does it.
  await adminAuth.setCustomUserClaims(sup.uid, { admin: true });
  await adminDb.collection('admin_users').doc(sup.uid).set({
    id: sup.uid, email: sup.email, name: sup.name, role: 'super', permissions: [], accountStatus: 'active',
    createdBy: 'cli_bootstrap', createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
  });
  ctx.adminUid.set(sup.key, sup.uid);
  for (const a of ADMINS.filter((x) => x.role !== 'super')) {
    await createLogin(a.uid, a.email, a.name);
    await adminUsersService.createAdmin(sup.uid, { email: a.email, name: a.name, permissions: a.permissions });
    if (a.status === 'suspended') await adminUsersService.setStatus(sup.uid, a.uid, 'suspended');
    ctx.adminUid.set(a.key, a.uid);
  }
  log(`${ADMINS.length} admins (1 super, ${ADMINS.filter((a) => a.status === 'suspended').length} suspended)`);
}

const admin = (key: string) => ctx.adminUid.get(key)!;

// ---------------------------------------------------------------- owners + PGs

function bedsOf(pg: PgSpec) {
  return pg.rooms.flatMap((r) => {
    const letters = r.labels ?? ['A', 'B', 'C', 'D'].slice(0, Number(r.sharing));
    return letters.map((l) => ({
      roomNumber: r.room,
      bedLabel: `${r.room}-${l}`,
      rentAmountPaise: rupees(r.rent),
      floor: r.floor,
      sharingType: r.sharing,
      acType: r.ac ? ('ac' as const) : ('non-ac' as const),
      roomAmenities: ['wooden_cupboard', 'study_table', 'mattress_pillow', ...(r.ac ? ['ac'] : [])],
    }));
  });
}

async function seedOwners(log: Log) {
  for (const o of OWNERS) {
    await createLogin(o.uid, o.email, o.name);
    ctx.ownerUid.set(o.key, o.uid);
    const primary = PGS.find((p) => p.owner === o.key && p.primary)!;
    // Onboarding wizard → ownersService.upsertProfile (the route's own service).
    await ownersService.upsertProfile(o.uid, {
      name: o.name,
      phone: o.phone,
      pgName: primary.pgName,
      address: primary.address,
      upiId: o.upiId,
      upiMerchantName: primary.pgName,
      pgCategory: primary.category,
      foodPlan: o.profile.foodPlan,
      ...(o.profile.foodCuisine ? { foodCuisine: o.profile.foodCuisine } : {}),
      noticePeriodDays: o.profile.noticePeriodDays,
      city: primary.city,
      area: primary.area,
      isListed: o.profile.listed,
      rentDueDay: o.profile.rentDueDay,
      lateFeePerDayPaise: o.profile.lateFeePerDayPaise,
      lateFeeGraceDays: o.profile.lateFeeGraceDays,
      pgAmenities: o.profile.amenities,
      totalFloors: Math.max(1, ...primary.rooms.map((r) => r.floor)),
    });
    await propertiesService.listProperties(o.uid); // materializes the primary property doc
    ctx.pgId.set(primary.key, o.uid);

    // Paid plan: owner submits a UPI reference, a finance admin approves it.
    if (o.plan.tier !== 'free') {
      const req = await subscriptionsService.submitUpgrade({ ownerId: o.uid, requestedPlan: o.plan.tier, billingCycle: o.plan.cycle, utrReference: utr(`plan-${o.key}`) });
      await subscriptionsService.approveUpgrade(req.id, admin('vikas'));
    }

    for (const pg of PGS.filter((p) => p.owner === o.key && !p.primary)) {
      const prop = await propertiesService.createProperty(o.uid, {
        pgName: pg.pgName,
        pgAddress: pg.address,
        pgCategory: pg.category,
        monthlyRent: Math.min(...pg.rooms.map((r) => r.rent)),
        rentDueDay: o.profile.rentDueDay,
      });
      ctx.pgId.set(pg.key, prop.id);
    }

    for (const pg of PGS.filter((p) => p.owner === o.key)) {
      await bedsService.createBedsBatch(o.uid, bedsOf(pg), ctx.pgId.get(pg.key));
      for (const b of pg.maintenanceBeds ?? []) await bedsService.updateBed(bedId(pg.key, b), o.uid, { status: 'maintenance' });
      if (pg.houseRules) {
        const sel = new Set([...DEFAULT_SELECTED, ...(pg.houseRules.ticked ?? [])]);
        for (const u of pg.houseRules.unticked ?? []) sel.delete(u);
        await houseRulesService.save(o.uid, ctx.pgId.get(pg.key)!, { selected: [...sel], custom: pg.houseRules.custom ?? [], timings: pg.houseRules.timings }, o.uid);
      }
      if (pg.messMenu) await messMenuService.save(o.uid, ctx.pgId.get(pg.key)!, pg.messMenu, o.uid);
    }
  }
  log(`${OWNERS.length} owners, ${PGS.length} PGs, ${PGS.reduce((n, p) => n + bedsOf(p).length, 0)} beds`);
}

// ---------------------------------------------------------------- staff

async function seedStaff(log: Log) {
  for (const s of STAFF) {
    const ownerId = ctx.ownerUid.get(s.owner)!;
    const m = await staffService.inviteStaff(ownerId, { name: s.name, email: s.email, phone: s.phone }, ownerId);
    const uid = m.id;
    ctx.staffUid.set(s.key, uid);
    const password = strongPassword();
    ctx.password.set(uid, password);
    await adminAuth.updateUser(uid, { password, emailVerified: true }); // SEED-ONLY: a login the demo can use
    await staffService.updatePermissions(uid, ownerId, s.permissions, ownerId);
    if (s.status === 'suspended') await staffService.updateStaffStatus(uid, ownerId, 'suspended', ownerId);
  }
  log(`${STAFF.length} wardens`);
}

// ---------------------------------------------------------------- residents (app accounts)

async function seedResidentAccounts(log: Log) {
  for (const r of RESIDENTS) {
    const twin = r.samePasswordAs ? RESIDENTS.find((x) => x.key === r.samePasswordAs) : undefined;
    await createLogin(r.uid, r.email, r.name, twin ? ctx.password.get(twin.uid) : undefined);
    await residentsService.register(r.uid, { name: r.name, phone: r.phone, email: r.email });
    ctx.residentUid.set(r.key, r.uid);
  }
  log(`${RESIDENTS.length} resident app accounts`);
}

// ---------------------------------------------------------------- stays + rent

function tenantInput(s: StaySpec): CreateTenantInput {
  const pg = pgSpec(s.pg);
  const room = pg.rooms.find((r) => s.bed.startsWith(`${r.room}-`))!;
  return {
    bedId: bedId(s.pg, s.bed),
    propertyId: ctx.pgId.get(s.pg),
    name: s.name,
    phone: s.phone,
    ...(s.email ? { email: s.email } : {}),
    idProofType: s.idProofType,
    ...(s.emergency ? { emergencyContactName: s.emergency.name, emergencyContactPhone: s.emergency.phone, emergencyContactRelation: s.emergency.relation } : {}),
    securityDepositPaise: rupees(s.depositRupees),
    depositPaidPaise: rupees(s.depositPaidRupees ?? s.depositRupees),
    moveInDate: moveInDateOf(s),
    initialRentAmountPaise: rupees(s.rent ?? room.rent),
  };
}

async function acceptedVersion(pg: PgKey): Promise<number | undefined> {
  const pub = await houseRulesService.publicFor(ctx.pgId.get(pg)!, ownerOf(pg).uid);
  return pub?.version;
}

/** Create the stay (directly or by confirming the resident's join request). */
async function createStay(s: StaySpec): Promise<StayRef> {
  const owner = ownerOf(s.pg);
  if (s.account?.via === 'join_request') {
    const uid = ctx.residentUid.get(s.account.resident)!;
    const jr = await joinRequestsService.request({
      propertyId: ctx.pgId.get(s.pg)!,
      residentUid: uid,
      message: `Hi, I'm looking for a bed from ${moveInDateOf(s)}. I work nearby.`,
      preferredSharing: pgSpec(s.pg).rooms.find((r) => s.bed.startsWith(`${r.room}-`))!.sharing,
      acceptedRulesVersion: await acceptedVersion(s.pg),
    });
    await joinRequestsService.accept(owner.uid, jr.id, owner.uid);
    await joinRequestsService.postMessage(jr.id, { kind: 'owner', ownerId: owner.uid, uid: owner.uid }, `Hi ${s.name.split(' ')[0]}, bed ${s.bed} is free. Rent and deposit as listed — come over any day to see it.`);
    await joinRequestsService.postMessage(jr.id, { kind: 'resident', uid }, 'Visited today, I’ll take it. Please confirm the bed.');
    const { tenant } = await joinRequestsService.confirmRoom(owner.uid, jr.id, tenantInput(s));
    const token = ((await adminDb.collection('tenants').doc(tenant.id).get()).data()?.token as string) || '';
    return { spec: s, tenantId: tenant.id, token, ownerId: owner.uid };
  }
  const res = await tenantsService.createTenant(owner.uid, tenantInput(s));
  const ref = { spec: s, tenantId: res.tenant.id, token: res.rawPortalToken, ownerId: owner.uid };
  if (s.account?.via === 'pass_link') {
    // The resident links the stay in their app with the pass link + last-4 PIN.
    await residentsService.linkWithPass(ctx.residentUid.get(s.account.resident)!, res.rawPortalToken, s.phone.slice(-4));
  }
  return ref;
}

/** Bills before the current month (createTenant made this month's) and payments. */
async function billsAndPayments(ref: StayRef, opts: { lastPeriod?: string } = {}) {
  const s = ref.spec;
  const owner = ownerOf(s.pg);
  const cur = currentPeriodIST();
  const moveIn = moveInDateOf(s);
  const moveInPeriod = moveIn.slice(0, 7);
  const last = opts.lastPeriod ?? cur;
  const rentPaise = tenantInput(s).initialRentAmountPaise!;
  const confirm = (period: string, how: 'upi' | 'cash') =>
    retry(() => rentService.confirmRent(owner.uid, `${ref.tenantId}_${period}`, owner.uid, { paymentReference: how === 'upi' ? utr(`${ref.tenantId}-${period}`) : 'Cash', skipNotify: true }));

  // History months: created and paid (last month stays unpaid when overdue).
  for (let p = moveInPeriod; p < cur && p <= last; p = shiftPeriodBy(p, 1)) {
    // Same rule as the first bill (lib/rentEligibility firstBillFor): never due before the move-in.
    const normalDue = rentDueDate(p, owner.profile.rentDueDay);
    const due = p === moveInPeriod && moveIn > normalDue ? moveIn : normalDue;
    await rentService.createRentRecord(owner.uid, { tenantId: ref.tenantId, period: p, lineItems: [{ label: 'Base Rent', amountPaise: rentPaise }], dueDate: due });
    const overdueMonth = s.pay === 'overdue' && p === shiftPeriodBy(cur, -1);
    if (!overdueMonth) await confirm(p, s.pay === 'paid_cash' ? 'cash' : 'upi');
    else if (s.remindedDaysAgo !== undefined) await rentService.recordReminded(owner.uid, `${ref.tenantId}_${p}`);
  }
  if (last < cur) return; // moved out before this month — this month's bill is cancelled by the move-out

  const id = `${ref.tenantId}_${cur}`;
  switch (s.pay) {
    case 'paid_upi':
      return void (await confirm(cur, 'upi'));
    case 'paid_cash':
      return void (await confirm(cur, 'cash'));
    case 'verify':
      return void (await rentService.claimPayment({ rentRecordId: id, ownerId: owner.uid, tenantId: ref.tenantId, normalizedUtr: utr(`claim-${ref.tenantId}`) }));
    case 'partial':
      return void (await retry(() => rentService.recordPartialPayment(owner.uid, id, owner.uid, { amountPaise: Math.round((rentPaise * 0.4) / 10000) * 10000, paymentReference: utr(`part-${ref.tenantId}`) })));
    default:
      if (s.remindedDaysAgo !== undefined && s.pay === 'pending') await rentService.recordReminded(owner.uid, id);
  }
}

async function moveOut(ref: StayRef) {
  const s = ref.spec;
  const mo = s.movedOut!;
  const owner = ownerOf(s.pg);
  const moveOutDate = 'atMonthEnd' in mo ? monthEnd(currentPeriodIST()) : isoDaysAgo(mo.daysAgo);
  const held = rupees(s.depositPaidRupees ?? s.depositRupees);
  const deduction = 'daysAgo' in mo && mo.deductionRupees ? rupees(mo.deductionRupees) : 0;
  await tenantsService.moveOutTenant(ref.tenantId, owner.uid, {
    moveOutDate,
    ...(deduction ? { depositDeductionsPaise: deduction, deductionReason: (mo as { deductionReason?: string }).deductionReason } : {}),
    refundPaise: held - deduction,
  });
  if ('daysAgo' in mo && mo.refundIssued) {
    const entries = await depositsService.listDeposits(owner.uid, ref.tenantId);
    const refund = entries.find((d) => d.type === 'refund');
    if (refund) await depositsService.markRefundIssued(owner.uid, refund.id, owner.uid, utr(`refund-${ref.tenantId}`));
  }
}

async function seedStays(log: Log) {
  const all = [...STAYS, ...TECH_PARK_STAYS, ...FAIZAN_STAYS, ...VIKRAM_STAYS];
  // Invariant the app enforces too: one CURRENT stay per account.
  const open = new Map<string, number>();
  for (const s of all) if (s.account && !(s.movedOut && 'daysAgo' in s.movedOut)) open.set(s.account.resident, (open.get(s.account.resident) ?? 0) + 1);
  for (const [k, n] of open) if (n > 2 || (n === 2 && k !== 'harini')) throw new Error(`Seed data: ${k} would have ${n} current stays`);

  // Phase A — past stays (moved out): create, link, pay, move out.
  for (const s of all.filter((x) => x.movedOut && 'daysAgo' in x.movedOut)) {
    const ref = await createStay(s);
    ctx.stays.set(stayKey(s), ref);
    await billsAndPayments(ref, { lastPeriod: isoDaysAgo((s.movedOut as { daysAgo: number }).daysAgo).slice(0, 7) });
    await moveOut(ref);
  }
  // Phase B — current stays (bulk PGs in parallel, a few at a time).
  const current = all.filter((x) => !(x.movedOut && 'daysAgo' in x.movedOut) && x.monthsAgo >= 0);
  const bulk = current.filter((x) => x.pg === 'ramesh.tech');
  const named = current.filter((x) => x.pg !== 'ramesh.tech');
  for (const s of named) {
    const ref = await createStay(s);
    ctx.stays.set(stayKey(s), ref);
    await billsAndPayments(ref);
    if (s.rulesAccepted === 'old') await houseRulesService.acceptForStay(ref.tenantId, (await acceptedVersion(s.pg))!, 'resident_app');
  }
  log(`${named.length} named stays + ${all.length - current.length} past stays`);
  await runPool(bulk, 4, async (s) => {
    const ref = await retry(() => createStay(s));
    ctx.stays.set(stayKey(s), ref);
    await billsAndPayments(ref);
  });
  log(`${bulk.length} residents at the 110-bed Whitefield Tech Park Residency`);
}

/** Things owners do to existing stays: deposit instalment, rent revision, advance, bed move, removal, notice-month move-out. */
async function stayChanges(log: Log) {
  for (const ref of ctx.stays.values()) {
    const s = ref.spec;
    const ownerUid = ref.ownerId;
    if ((s.depositPaidRupees ?? s.depositRupees) < s.depositRupees && !s.movedOut) {
      await depositsService.recordEntry(ownerUid, ref.tenantId, { type: 'installment', amountPaise: rupees(Math.round((s.depositRupees - (s.depositPaidRupees ?? 0)) / 2)), reason: 'Second deposit instalment', reference: utr(`dep2-${ref.tenantId}`), recordedBy: ownerUid });
    }
    if (s.advanceMonths) await retry(() => rentService.recordAdvance(ownerUid, ref.tenantId, { months: s.advanceMonths!, paymentReference: utr(`adv-${ref.tenantId}`), actorUid: ownerUid }));
    if (s.revision) await tenantsService.reviseRent(ref.tenantId, ownerUid, { amountPaise: rupees(s.revision.rupees), effectivePeriod: shiftPeriodBy(currentPeriodIST(), s.revision.fromNextMonth ? 1 : 0), reason: s.revision.reason, actorUid: ownerUid });
    if (s.transferTo) await tenantsService.transferTenant(ref.tenantId, ownerUid, { newBedId: bedId(s.pg, s.transferTo.bed), reason: s.transferTo.reason, actorUid: ownerUid });
    if (s.removed) await tenantsService.softDeleteTenant(ref.tenantId, ownerUid, ownerUid);
    if (s.movedOut && 'atMonthEnd' in s.movedOut) await moveOut(ref);
  }
  // Phase D — a stay that starts next month (allowed only because the old stay has a move-out date).
  for (const s of STAYS.filter((x) => x.monthsAgo < 0)) ctx.stays.set(stayKey(s), await createStay(s));
  log('deposit instalments, rent revision, advance rent, bed move, removal, month-end move-out, next-month booking');
}

// ---------------------------------------------------------------- rules (v2) + acceptance

async function rulesUpdates(log: Log) {
  for (const pg of PGS.filter((p) => p.houseRules?.revisedCustom)) {
    const owner = ownerOf(pg.key);
    const cur = await houseRulesService.get(owner.uid, ctx.pgId.get(pg.key)!);
    await houseRulesService.save(owner.uid, ctx.pgId.get(pg.key)!, { selected: cur.selected, custom: [...cur.custom, pg.houseRules!.revisedCustom!], timings: cur.timings }, owner.uid);
  }
  for (const ref of ctx.stays.values()) {
    if (ref.spec.rulesAccepted === 'current') {
      const v = await acceptedVersion(ref.spec.pg);
      if (v) await houseRulesService.acceptForStay(ref.tenantId, v, ref.spec.account ? 'resident_app' : 'pass');
    }
  }
  log('house rules revised to v2 for 2 PGs; residents accepted / pending re-acceptance');
}

// ---------------------------------------------------------------- join requests (other states)

async function joinRequests(log: Log) {
  for (const j of JOIN_REQUESTS) {
    const uid = ctx.residentUid.get(j.resident)!;
    const owner = ownerOf(j.pg);
    const jr = await joinRequestsService.request({
      propertyId: ctx.pgId.get(j.pg)!,
      residentUid: uid,
      message: j.message,
      ...(j.sharing ? { preferredSharing: j.sharing } : {}),
      ...(j.moveInInDays !== undefined ? { preferredMoveIn: todayIST(Date.now() + j.moveInInDays * DAY) } : {}),
      acceptedRulesVersion: await acceptedVersion(j.pg),
    });
    if (j.outcome === 'accepted') {
      await joinRequestsService.accept(owner.uid, jr.id, owner.uid);
      for (const m of j.chat ?? []) {
        await joinRequestsService.postMessage(jr.id, m.from === 'owner' ? { kind: 'owner', ownerId: owner.uid, uid: owner.uid } : { kind: 'resident', uid }, m.text);
      }
    } else if (j.outcome === 'declined') {
      await joinRequestsService.decline(owner.uid, jr.id, owner.uid, j.declineReason);
    } else if (j.outcome === 'cancelled') {
      await joinRequestsService.cancel(uid, jr.id);
    }
  }
  log(`${JOIN_REQUESTS.length} join requests (pending, accepted + chat, declined, cancelled)`);
}

// ---------------------------------------------------------------- operations

async function operations(log: Log) {
  const stayOf = (pg: PgKey, bed: string) => findStay(pg, bed)!;
  const staffUid = (k: string) => ctx.staffUid.get(k)!;

  for (const t of TICKETS) {
    const ref = stayOf(t.stay.pg, t.stay.bed);
    const ticket = await maintenanceService.createTicket({ ownerId: ref.ownerId, tenantId: ref.tenantId, category: t.category, description: t.description });
    if (t.status !== 'open') await maintenanceService.updateStatus(ticket.id, ref.ownerId, 'in_progress', t.by ? staffUid(t.by) : ref.ownerId);
    if (t.status === 'resolved') await maintenanceService.updateStatus(ticket.id, ref.ownerId, 'resolved', t.by ? staffUid(t.by) : ref.ownerId, t.note);
  }

  for (const o of OWNERS) {
    const uid = o.uid;
    for (const n of o.notices) {
      const notice = await noticesService.create({
        ownerId: uid,
        propertyId: ctx.pgId.get(n.pg),
        title: n.title,
        body: n.body,
        audience: n.audience,
        ...(n.room ? { roomNumber: n.room } : {}),
        pinned: !!n.pinned,
        expiresAt: n.expiresInDays !== undefined ? todayIST(Date.now() + n.expiresInDays * DAY) : null,
        createdBy: uid,
        createdByName: o.name,
      });
      if (n.removed) await noticesService.softDelete(notice.id, uid);
    }
    for (const e of o.expenses) {
      const period = shiftPeriodBy(currentPeriodIST(), -e.monthsAgo);
      let date = `${period}-${pad2(e.day)}`;
      if (date > today()) date = today();
      const exp = await expensesService.create(uid, uid, { category: e.category, amountPaise: rupees(e.amount), note: e.note, vendor: e.vendor, date, propertyId: ctx.pgId.get(e.pg) });
      if (e.removed) await expensesService.delete(uid, exp.id);
    }
    for (const a of o.assets) {
      const asset = await assetsService.create(uid, { uid, role: 'owner' }, {
        propertyId: ctx.pgId.get(a.pg),
        location: a.location,
        ...(a.room ? { roomNumber: a.room } : {}),
        name: a.name,
        category: a.category,
        quantity: a.quantity,
        condition: 'good',
        purchaseDate: a.purchasedDaysAgo ? isoDaysAgo(a.purchasedDaysAgo) : null,
        warrantyUntil: a.warrantyDays ? todayIST(Date.now() + a.warrantyDays * DAY) : null,
      });
      if (a.condition !== 'good') await assetsService.update(uid, { uid, role: 'owner' }, asset.id, { condition: a.condition, note: 'Found during the monthly inventory check' });
    }
    for (const u of o.utilities) {
      const bill = await utilitiesService.create(uid, uid, {
        propertyId: ctx.pgId.get(u.pg),
        type: u.type,
        provider: u.provider,
        period: shiftPeriodBy(currentPeriodIST(), -u.monthsAgo),
        scope: u.scope,
        ...(u.room ? { roomNumber: u.room } : {}),
        totalPaise: rupees(u.totalRupees),
        meter: u.meter ?? null,
        rule: u.rule,
      });
      if (u.then !== 'keep_pending') await utilitiesService.apply(uid, uid, bill.id);
      if (u.then === 'apply_then_void') await utilitiesService.void(uid, uid, bill.id, u.voidReason || 'Entered by mistake');
    }
    for (const m of o.supportChat ?? []) await supportService.sendMessage(uid, m.from, m.from === 'owner' ? uid : admin('neha'), m.text);
  }

  for (const t of TASKS) {
    const ownerId = ctx.ownerUid.get(t.owner)!;
    const by = ctx.staffUid.get(t.by) ?? ctx.ownerUid.get(t.by)!;
    const assignee = STAFF.find((s) => s.key === t.assignTo);
    const task = await tasksService.create({
      ownerId,
      title: t.title,
      ...(t.note ? { note: t.note } : {}),
      ...(assignee ? { assignedToUid: ctx.staffUid.get(assignee.key), assignedToName: assignee.name } : {}),
      ...(t.dueInDays !== undefined ? { dueDate: todayIST(Date.now() + t.dueInDays * DAY) } : {}),
      createdBy: by,
    });
    if (t.done) await tasksService.setStatus(task.id, ownerId, 'done', assignee ? ctx.staffUid.get(assignee.key)! : by);
  }
  for (const v of VISITORS) {
    const ownerId = ctx.ownerUid.get(v.owner)!;
    const visitor = await visitorsService.checkIn({ ownerId, name: v.name, purpose: v.purpose, ...(v.visiting ? { visitingResident: v.visiting } : {}), ...(v.room ? { roomNumber: v.room } : {}), ...(v.phone ? { phone: v.phone } : {}), recordedBy: ctx.staffUid.get(v.by) ?? ownerId });
    if (v.checkedOut) await visitorsService.checkOut(visitor.id, ownerId);
  }
  for (const g of GUESTS) {
    const ownerId = ownerOf(g.pg).uid;
    const stay = await guestsService.checkIn(ownerId, ctx.staffUid.get(g.by) ?? ownerId, {
      bedId: bedId(g.pg, g.bed),
      name: g.name,
      phone: g.phone,
      checkInDate: isoDaysAgo(g.fromDaysAgo),
      checkOutDate: isoDaysAgo(g.fromDaysAgo - g.nights),
      billingMode: 'per_night',
      nightlyRatePaise: rupees(g.ratePerNight),
      amountPaidPaise: g.paid ? rupees(g.ratePerNight * g.nights) : 0,
      idProofType: 'aadhaar',
      ...(g.notes ? { notes: g.notes } : {}),
    });
    if (g.checkOut) await guestsService.checkOut(ownerId, stay.id);
  }
  log('tickets, notices, expenses, inventory, utility bills, support chats, tasks, visitors, guests');
}

// ---------------------------------------------------------------- reviews + ratings

async function reviews(log: Log) {
  for (const r of REVIEWS) {
    const res = RESIDENTS.find((x) => x.key === r.resident)!;
    const owner = ownerOf(r.pg);
    const out = await reviewsService.submitPgReview({ reviewerUid: res.uid, reviewerRole: 'resident', reviewerName: res.name, reviewerPhone: res.phone, ownerId: owner.uid, propertyId: ctx.pgId.get(r.pg)!, rating: r.rating, text: r.text });
    if (r.hiddenByAdmin) await reviewsService.setPgReviewHidden(out.id, true, admin('divya'));
  }
  for (const r of STAFF_RATINGS) {
    const res = RESIDENTS.find((x) => x.key === r.resident)!;
    await reviewsService.submitStaffRating({ reviewerUid: res.uid, reviewerName: res.name, reviewerPhone: res.phone, staffUid: ctx.staffUid.get(r.staff)!, rating: r.rating, note: r.note });
  }
  log(`${REVIEWS.length} PG reviews (1 hidden by an admin), ${STAFF_RATINGS.length} warden ratings`);
}

// ---------------------------------------------------------------- admin + account states

async function accountStates(log: Log) {
  for (const o of OWNERS) {
    if (o.upgradeRequest) {
      const req = await subscriptionsService.submitUpgrade({ ownerId: o.uid, requestedPlan: o.upgradeRequest.tier, billingCycle: o.upgradeRequest.cycle, utrReference: utr(`upgrade-${o.key}`) });
      if (o.upgradeRequest.outcome === 'rejected') await subscriptionsService.rejectUpgrade(req.id, admin('vikas'), o.upgradeRequest.rejectReason || 'Payment not found');
    }
    for (const f of o.featuresOff ?? []) await adminPgService.setFeature({ ownerId: o.uid, feature: f, enabled: false, actorUid: admin('divya') });
    if (o.closure) {
      await accountDeletionService.requestOwnerClosure(o.uid, o.closure.reason);
      if (o.closure.withdrawn) await accountDeletionService.withdrawOwnerClosure(o.uid);
    }
    if (o.suspended) await adminAccountsService.setAccountStatus({ targetType: 'owner', targetId: o.uid, suspend: true, reason: o.suspended.reason, actorUid: admin('divya') });
  }
  for (const r of RESIDENTS.filter((x) => x.deleteAccount)) {
    await accountDeletionService.deleteResidentAccount(r.uid, 'Moving back to Kochi; I will use the pass link for rent.');
  }
  for (const c of CLIENT_ERRORS) {
    for (let i = 0; i < c.times; i++) await recordClientLog({ level: 'error', source: 'client', message: c.message, code: c.code, route: c.route, userAgent: c.userAgent });
  }
  log('upgrade requests (pending / rejected), features off, closure requests, suspended owner, deleted resident account, browser errors');
}

/** SEED-ONLY time travel for plan dates, then the REAL nightly expiry job. */
async function planClock(log: Log) {
  for (const o of OWNERS) {
    const p = o.plan;
    if (p.tier === 'free' || p.state === 'active') continue;
    const ms = p.state === 'ending' ? Date.now() + p.endsInDays * DAY : Date.now() - p.endedDaysAgo * DAY;
    await adminDb.collection('owners').doc(o.uid).update({ subscriptionExpiresAt: Timestamp.fromMillis(ms) });
  }
  const res = await subscriptionsService.runExpiryJob();
  log(`plan dates set; nightly expiry job → ${res.reminded} reminder(s), ${res.downgraded} downgrade(s)`);
}

// ---------------------------------------------------------------- entry

export interface SeedSummary {
  owners: number;
  pgs: number;
  stays: number;
  credentials: string;
  checks: Check[];
}

export async function runSeed(log: Log, opts: { wipe: boolean }): Promise<SeedSummary> {
  if (opts.wipe) await wipePreviousSeed(log);
  await seedAdmins(log);
  await seedOwners(log);
  await seedStaff(log);
  await seedResidentAccounts(log);
  await writeManifest(); // recorded early, so even a failed run can be wiped next time
  await seedStays(log);
  await stayChanges(log);
  await rulesUpdates(log);
  await joinRequests(log);
  await operations(log);
  await reviews(log);
  await accountStates(log);
  await planClock(log);
  await writeManifest();
  const pair = [...ctx.stays.values()].filter((x) => x.spec.name === 'Amit Kumar' && x.spec.pg === 'ramesh.annexe');
  const checks = await verifyIsolation({
    owners: OWNERS.map((o) => ({ key: o.key, uid: o.uid })),
    residents: RESIDENTS,
    passwords: ctx.password,
    passPair: pair.map((x) => ({ tenantId: x.tenantId, token: x.token, pin: x.spec.phone.slice(-4) })),
  });
  for (const c of checks) log(`${c.ok ? '✔' : '✖'} ${c.name} — ${c.detail}`);
  return { owners: OWNERS.length, pgs: PGS.length, stays: ctx.stays.size, credentials: credentialsMarkdown(checks), checks };
}

/** The deployment the links point at: NEXT_PUBLIC_APP_URL from the target's env. */
export function appBaseUrl(): string {
  const url = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+/.test(url)) {
    throw new Error('NEXT_PUBLIC_APP_URL is not set — start the seeder with `npm run seed -- --target=…` so it is read from the env.');
  }
  return url;
}

/** One line per resident account: how they got each stay and where their join requests stand. */
function residentStory(r: (typeof RESIDENTS)[number]): string {
  const parts: string[] = [];
  for (const s of STAYS.filter((x) => x.account?.resident === r.key)) {
    const pg = pgSpec(s.pg).pgName;
    const how = s.account!.via === 'join_request' ? `found ${pg} in search → join request → owner approved + chatted → room confirmed` : `added by ${pg}, linked the stay in the app with pass + PIN`;
    const state = s.movedOut ? ('daysAgo' in s.movedOut ? ' (moved out — past stay)' : ' (moving out at month end)') : s.monthsAgo < 0 ? ' (starts next month)' : '';
    parts.push(`${how}${state}`);
  }
  for (const j of JOIN_REQUESTS.filter((x) => x.resident === r.key)) {
    const outcome = { pending: 'waiting for the owner', accepted: 'accepted — chatting with the owner', declined: 'declined by the owner', cancelled: 'cancelled by the resident' }[j.outcome];
    parts.push(`request to ${pgSpec(j.pg).pgName}: ${outcome}`);
  }
  if (r.deleteAccount) parts.push('then DELETED their account (soft, restorable 30 days)');
  if (r.samePasswordAs) parts.push(`same name + password as ${RESIDENTS.find((x) => x.key === r.samePasswordAs)!.email} (isolation test)`);
  return parts.join(' · ') || 'just signed up — no stay or requests yet';
}

function credentialsMarkdown(checks: Check[]): string {
  // From the target's env (scripts/seed.mjs validates it) — never a hardcoded host.
  const base = appBaseUrl();
  const row = (...c: string[]) => `| ${c.join(' | ')} |`;
  const pw = (uid: string) => '`' + (ctx.password.get(uid) ?? '—') + '`';
  const note = (o: OwnerSpec) =>
    [
      o.plan.tier === 'free' ? 'Free' : `${o.plan.tier[0].toUpperCase()}${o.plan.tier.slice(1)}${o.plan.state === 'active' ? '' : ` (${o.plan.state})`}`,
      `${PGS.filter((p) => p.owner === o.key).length} PG(s)`,
      o.suspended ? 'SUSPENDED' : '',
      o.closure && !o.closure.withdrawn ? 'closure requested' : '',
      o.featuresOff?.length ? `admin off: ${o.featuresOff.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  const passes = [...ctx.stays.values()].filter((s) => s.spec.pg !== 'ramesh.tech' && !s.spec.movedOut && !s.spec.removed).slice(0, 25);
  return [
    '# PGPass demo seed — logins',
    '',
    `App: ${base}  ·  Every account has its own password (regenerated on each seed run). Keep this file private.`,
    '',
    `## Admins — ${base}/admin`,
    row('Name', 'Email', 'Password', 'Access'),
    row('---', '---', '---', '---'),
    ...ADMINS.map((a) => row(a.name, a.email, pw(a.uid), a.role === 'super' ? 'Super admin' : `${(a.permissions || []).join(', ')}${a.status === 'suspended' ? ' · SUSPENDED' : ''}`)),
    '',
    `## Owners — ${base}/login`,
    row('Name', 'Email', 'Password', 'Case'),
    row('---', '---', '---', '---'),
    ...OWNERS.map((o) => row(o.name, o.email, pw(o.uid), note(o))),
    '',
    `## Wardens — ${base}/login`,
    row('Name', 'Email', 'Password', 'Owner', 'Permissions'),
    row('---', '---', '---', '---', '---'),
    ...STAFF.map((s) => row(s.name, s.email, pw(ctx.staffUid.get(s.key)!), OWNERS.find((o) => o.key === s.owner)!.name, `${s.permissions.join(', ')}${s.status === 'suspended' ? ' · SUSPENDED' : ''}`)),
    '',
    `## Residents — ${base}/resident/login`,
    'Every resident below signed up in the app themselves (email + password). The last column says how each got their stay.',
    '',
    row('Name', 'Email', 'Password', 'How they got their stay / requests'),
    row('---', '---', '---', '---'),
    ...RESIDENTS.map((r) => row(r.name, r.email, pw(r.uid), residentStory(r))),
    '',
    '## Resident pass links (no account; PIN = last 4 digits of the phone)',
    row('Resident', 'PG · bed', 'Pass link', 'PIN'),
    row('---', '---', '---', '---'),
    ...passes.map((s) => row(s.spec.name, `${pgSpec(s.spec.pg).pgName} · ${s.spec.bed}`, `${base}/t/${s.token}`, s.spec.phone.slice(-4))),
    '',
    '## Isolation checks (run on this seed)',
    ...checks.map((c) => `- ${c.ok ? '✔' : '✖'} ${c.name} — ${c.detail}`),
    '',
  ].join('\n');
}
