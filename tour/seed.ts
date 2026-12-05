import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { FieldPath, Timestamp, getFirestore, type Firestore } from 'firebase-admin/firestore';
import {
  ADMIN,
  ANNEXE,
  ANNEXE_BEDS,
  ANNEXE_TENANTS,
  ASSETS,
  EXPENSES_MONTHLY,
  EXPENSES_ONE_OFF,
  FAIZAN_CHAT,
  JOINER,
  LAKSHMI_BEDS,
  LAKSHMI_TENANTS,
  LINKABLE_STAY,
  NEW_RESIDENT,
  NOTICES,
  OWNER,
  OWNER2,
  PORTAL_STAY,
  RESIDENTS,
  REVIEWS,
  SRI_SAI_BEDS,
  SRI_SAI_TENANTS,
  STAFF,
  SUPPORT_ADMIN,
  SUPPORT_CHAT,
  TASKS,
  TICKETS,
  TOUR_PASSWORD,
  VISITORS,
  isoDaysAgo,
  monthsBetween,
  periodOf,
  shiftPeriod,
  todayISO,
  type BedSeed,
  type TenantSeed,
} from './data';

/**
 * Seeds the app-tour dataset into the LOCAL emulators (Playwright globalSetup,
 * also run on its own by `npm run tour -- --seed-only`).
 *
 * Safe by construction: refuses non-loopback emulator hosts, and only deletes
 * data owned by the `tour-*` ids (plus the two accounts the tour signs up), so
 * the e2e suite's data and your own dev seed are never touched.
 */

export const TOUR_PROJECT_ID = process.env.TOUR_PROJECT_ID || 'demo-pgpass';
export const TOUR_OUT = path.resolve(__dirname, '../tour-results');
export const TOUR_AUTH_DIR = path.join(TOUR_OUT, '.auth');

process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/;

const DAY = 86_400_000;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** A deterministic 12-digit UPI UTR for a seed key (same key → same UTR). */
const utr = (key: string) => {
  const digits = sha256(key)
    .split('')
    .map((c) => parseInt(c, 16) % 10)
    .join('');
  return `${'3456'[parseInt(sha256(key)[0], 16) % 4]}${digits.slice(0, 11)}`;
};
/** Deterministic small integer in [min, max] for a seed key. */
const pick = (key: string, min: number, max: number) => min + (parseInt(sha256(key).slice(0, 8), 16) % (max - min + 1));
/** `YYYY-MM-DD` at a given IST time → Timestamp. */
const at = (isoDate: string, hh = 10, mm = 30) =>
  Timestamp.fromDate(new Date(`${isoDate}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`));
const ago = (ms: number) => Timestamp.fromMillis(Date.now() - ms);
const minutesAgo = (m: number) => ago(m * 60_000);

interface Doc {
  path: string;
  data: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------
function buildOwnerWorld(opts: {
  owner: typeof OWNER | typeof OWNER2;
  plan: 'free' | 'growth';
  category: 'gents' | 'ladies';
  properties: Array<{
    id: string;
    pgName: string;
    pgAddress: string;
    city: string;
    area: string;
    listed: boolean;
    primary: boolean;
  }>;
  beds: BedSeed[];
  tenants: TenantSeed[];
}) {
  const docs: Doc[] = [];
  const now = Timestamp.now();
  const period = periodOf();
  const { owner } = opts;
  const quotas =
    opts.plan === 'growth'
      ? { maxBeds: 100, maxTenants: 100, maxPhotos: 500, maxStaff: 1 }
      : { maxBeds: 20, maxTenants: 20, maxPhotos: 40, maxStaff: 0 };
  const amenities = [
    'wifi',
    'food',
    'power_backup',
    'washing_machine',
    'cleaning',
    'ro_water',
    'cctv',
    'geyser',
    'attached_washroom',
    'wooden_cupboard',
  ];

  docs.push({
    path: `owners/${owner.uid}`,
    data: {
      id: owner.uid,
      name: owner.name,
      email: owner.email,
      phone: owner.phone,
      pgName: owner.pgName,
      pgAddress: owner.pgAddress,
      address: owner.pgAddress,
      city: owner.city,
      area: owner.area,
      isListed: true,
      upiId: owner.upiId,
      upiMerchantName: owner.pgName,
      accountStatus: 'active',
      plan: opts.plan,
      ...(opts.plan === 'growth' ? { subscriptionExpiresAt: Timestamp.fromMillis(Date.now() + 41 * DAY) } : {}),
      ...quotas,
      pgCategory: opts.category,
      foodPlan: '2_meals',
      foodCuisine: 'both',
      noticePeriodDays: 30,
      rentDueDay: 5,
      lateFeePerDayPaise: 5000,
      lateFeeGraceDays: 3,
      pgAmenities: amenities,
      totalFloors: Math.max(...opts.beds.filter((b) => b.propertyId === owner.uid).map((b) => b.floor)),
      createdAt: Timestamp.fromMillis(Date.now() - 420 * DAY),
      updatedAt: now,
    },
  });

  // Receipt numbers run per property in payment order.
  const receiptSeq = new Map<string, number>();
  const rentDocs: Array<Doc & { paidOn?: string; propertyId: string }> = [];

  for (const t of opts.tenants) {
    const bed = opts.beds.find((b) => b.label === t.bedLabel && opts.properties.some((p) => p.id === b.propertyId))!;
    const prop = opts.properties.find((p) => p.id === bed.propertyId)!;
    const rentPaise = bed.rent * 100;
    const moveInPeriod = shiftPeriod(period, -t.monthsAgo);
    const moveInDate = `${moveInPeriod}-${String(t.moveInDay).padStart(2, '0')}`;
    const depositPaid = t.plan === 'partial' ? 500000 : rentPaise;

    docs.push({
      path: `beds/${bed.id}`,
      data: bedData(bed, { id: t.id, name: t.name, phone: t.phone }),
    });
    docs.push({
      path: `tenants/${t.id}`,
      data: {
        id: t.id,
        ownerId: owner.uid,
        propertyId: prop.id,
        ownerName: owner.name,
        bedId: bed.id,
        bedLabel: bed.label,
        roomNumber: bed.room,
        name: t.name,
        phone: t.phone,
        phoneLast4: t.phone.slice(-4),
        ...(t.email ? { email: t.email } : {}),
        ...(t.residentUid ? { residentUid: t.residentUid, residentLinkedAt: at(moveInDate, 18) } : {}),
        idProofType: t.idProofType,
        emergencyContactName: t.emergency.name,
        emergencyContactPhone: t.emergency.phone,
        emergencyContactRelation: t.emergency.relation,
        accountStatus: 'active',
        securityDepositPaise: rentPaise,
        depositPaidPaise: depositPaid,
        rentAmountPaise: rentPaise,
        monthlyRent: bed.rent,
        moveInDate,
        token: t.token,
        deletedAt: null,
        createdAt: at(moveInDate, 9, 15),
        updatedAt: now,
      },
    });
    docs.push({
      path: `portal_tokens/${sha256(t.token)}`,
      data: {
        tokenHash: sha256(t.token),
        tenantId: t.id,
        ownerId: owner.uid,
        expiresAt: Timestamp.fromMillis(Date.now() + 120 * DAY),
        singleUse: false,
        usedAt: null,
        revokedAt: null,
        createdAt: at(moveInDate, 9, 20),
      },
    });
    docs.push({
      path: `deposits/tour-dep-${t.id}`,
      data: {
        id: `tour-dep-${t.id}`,
        ownerId: owner.uid,
        propertyId: prop.id,
        tenantId: t.id,
        tenantName: t.name,
        type: 'installment',
        amountPaise: depositPaid,
        reason: t.plan === 'partial' ? 'Security deposit — first instalment' : 'Security deposit at move-in',
        reference: utr(`dep-${t.id}`),
        recordedBy: owner.uid,
        createdAt: at(moveInDate, 9, 30),
      },
    });

    // Rent: at most the last 6 months, starting at the move-in month.
    const firstPeriod = monthsBetween(moveInPeriod, shiftPeriod(period, -5)) > 0 ? shiftPeriod(period, -5) : moveInPeriod;
    const months = monthsBetween(firstPeriod, period);
    for (let i = 0; i <= months; i++) {
      const p = shiftPeriod(firstPeriod, i);
      const isCurrent = p === period;
      const isLast = p === shiftPeriod(period, -1);
      const due = p === moveInPeriod && moveInDate > `${p}-05` ? moveInDate : `${p}-05`;
      let status: 'paid' | 'pending' | 'verify' = 'paid';
      let paidPaise = rentPaise;
      let reference: string | undefined = utr(`${t.id}-${p}`);
      let extra: Record<string, unknown> = {};

      if (isCurrent) {
        if (t.plan === 'pending' || t.plan === 'overdue') {
          status = 'pending';
          paidPaise = 0;
          reference = undefined;
        } else if (t.plan === 'verify') {
          status = 'verify';
          paidPaise = 0;
          extra = { claimedAt: minutesAgo(pick(t.id, 40, 900)) };
        } else if (t.plan === 'partial') {
          status = 'pending';
          paidPaise = 400000;
        } else if (t.plan === 'paid_cash') {
          reference = undefined;
        }
      } else if (isLast && t.plan === 'overdue') {
        status = 'pending';
        paidPaise = 0;
        reference = undefined;
        extra = { lastRemindedAt: Timestamp.fromMillis(Date.now() - 2 * DAY) };
      } else if (t.plan === 'paid_cash') {
        reference = undefined;
      }

      // Paid on a believable day around the due date, never in the future.
      let paidOn: string | undefined;
      if (status === 'paid') {
        const offset = pick(`${t.id}${p}`, -3, 2);
        const candidate = new Date(`${due}T12:00:00+05:30`).getTime() + offset * DAY;
        const ts = Math.min(candidate, Date.now() - 60 * 60_000);
        paidOn = todayISO(new Date(Math.max(ts, new Date(`${moveInDate}T12:00:00+05:30`).getTime())));
      }

      rentDocs.push({
        path: `rent_records/${t.id}_${p}`,
        propertyId: prop.id,
        paidOn,
        data: {
          id: `${t.id}_${p}`,
          ownerId: owner.uid,
          propertyId: prop.id,
          tenantId: t.id,
          tenantName: t.name,
          bedId: bed.id,
          bedLabel: bed.label,
          roomNumber: bed.room,
          period: p,
          lineItems: [{ label: 'Base Rent', amountPaise: rentPaise }],
          prorated: false,
          amountDuePaise: rentPaise,
          amountPaidPaise: paidPaise,
          status,
          dueDate: due,
          ...(reference && paidPaise > 0 ? { paymentReference: reference } : {}),
          ...(status === 'verify' ? { paymentReference: utr(`claim-${t.id}-${p}`) } : {}),
          ...(paidOn
            ? {
                paidDate: paidOn,
                confirmedAt: at(paidOn, 19, pick(t.id + p, 0, 59)),
                confirmedBy: owner.uid,
                paidBeforeSettlePaise: 0,
              }
            : {}),
          ...extra,
          createdAt: at(`${p}-01`, 0, 30),
          updatedAt: paidOn ? at(paidOn, 19) : now,
        },
      });
    }
  }

  // Receipt numbers in the order payments were confirmed.
  rentDocs
    .filter((r) => r.paidOn)
    .sort((a, b) => (a.paidOn! < b.paidOn! ? -1 : a.paidOn! > b.paidOn! ? 1 : a.path.localeCompare(b.path)))
    .forEach((r) => {
      const n = (receiptSeq.get(r.propertyId) ?? 0) + 1;
      receiptSeq.set(r.propertyId, n);
      r.data.receiptNumber = n;
    });
  docs.push(...rentDocs.map(({ path: p, data }) => ({ path: p, data })));

  // Beds with nobody in them.
  for (const b of opts.beds) {
    if (docs.some((d) => d.path === `beds/${b.id}`)) continue;
    docs.push({ path: `beds/${b.id}`, data: bedData(b) });
  }

  for (const p of opts.properties) {
    const beds = opts.beds.filter((b) => b.propertyId === p.id);
    docs.push({
      path: `properties/${p.id}`,
      data: {
        id: p.id,
        ownerId: owner.uid,
        isPrimary: p.primary,
        pgName: p.pgName,
        pgAddress: p.pgAddress,
        city: p.city,
        area: p.area,
        isListed: p.listed,
        pgCategory: opts.category,
        foodPlan: '2_meals',
        foodCuisine: 'both',
        totalFloors: Math.max(...beds.map((b) => b.floor)),
        monthlyRent: Math.min(...beds.map((b) => b.rent)),
        rentDueDay: 5,
        lateFeePerDayPaise: 5000,
        lateFeeGraceDays: 3,
        pgAmenities: amenities,
        nextReceiptSeq: (receiptSeq.get(p.id) ?? 0) + 1,
        createdAt: Timestamp.fromMillis(Date.now() - (p.primary ? 420 : 150) * DAY),
        updatedAt: now,
      },
    });
  }
  // Legacy owner-level counter mirrors the primary property's.
  (docs[0].data as Record<string, unknown>).nextReceiptSeq = (receiptSeq.get(owner.uid) ?? 0) + 1;
  return docs;
}

function bedData(b: BedSeed, tenant?: { id: string; name: string; phone: string }) {
  const amenities = ['wooden_cupboard', 'study_table', 'bedside_socket', 'mattress_pillow', ...(b.ac ? ['ac'] : [])];
  return {
    id: b.id,
    ownerId: b.ownerId,
    propertyId: b.propertyId,
    floor: b.floor,
    roomNumber: b.room,
    bedLabel: b.label,
    sharingType: b.sharing,
    acType: b.ac ? 'ac' : 'non-ac',
    roomAmenities: amenities,
    monthlyRent: b.rent,
    rentAmountPaise: b.rent * 100,
    status: tenant ? 'occupied' : b.maintenance ? 'maintenance' : 'vacant',
    tenantId: tenant?.id ?? null,
    tenantName: tenant?.name ?? null,
    tenantPhone: tenant?.phone ?? null,
    deletedAt: null,
    createdAt: Timestamp.fromMillis(Date.now() - 400 * DAY),
    updatedAt: Timestamp.now(),
  };
}

function buildOperations(): Doc[] {
  const docs: Doc[] = [];
  const period = periodOf();
  const today = todayISO();
  const o = OWNER.uid;
  const tenantById = new Map(SRI_SAI_TENANTS.map((t) => [t.id, t]));

  // Staff warden.
  docs.push({
    path: `staff/${STAFF.uid}`,
    data: {
      id: STAFF.uid,
      ownerId: o,
      name: STAFF.name,
      email: STAFF.email,
      phone: STAFF.phone,
      role: 'warden',
      accountStatus: 'active',
      permissions: ['collect_rent', 'manage_tenants', 'manage_beds', 'manage_guests', 'manage_maintenance'],
      invitedBy: o,
      ratingAgg: { count: 1, sum: 5 },
      deletedAt: null,
      createdAt: Timestamp.fromMillis(Date.now() - 300 * DAY),
      updatedAt: Timestamp.now(),
    },
  });

  // Expenses: this month (only bills already due) + the two months before.
  for (let back = 0; back <= 2; back++) {
    const p = shiftPeriod(period, -back);
    for (const e of EXPENSES_MONTHLY) {
      const date = `${p}-${String(e.day).padStart(2, '0')}`;
      if (date > today) continue;
      const id = `tour-exp-${p}-${e.vendor
        .replace(/[^a-z]/gi, '')
        .toLowerCase()
        .slice(0, 14)}`;
      const amount = Math.round(e.amount * (1 + (pick(id, 0, 8) - 4) / 100)); // bills vary a little month to month
      docs.push({ path: `expenses/${id}`, data: expense(id, e.category, amount, e.vendor, e.note, date) });
    }
  }
  for (const e of EXPENSES_ONE_OFF) {
    const date = isoDaysAgo(e.daysAgo);
    const id = `tour-exp-oneoff-${e.vendor
      .replace(/[^a-z]/gi, '')
      .toLowerCase()
      .slice(0, 14)}`;
    docs.push({ path: `expenses/${id}`, data: expense(id, e.category, e.amount, e.vendor, e.note, date) });
  }

  // Maintenance tickets.
  TICKETS.forEach((tk, i) => {
    const t = tenantById.get(tk.tenantId)!;
    const id = `tour-ticket-${i + 1}`;
    const created = ago(tk.hoursAgo * 3_600_000);
    docs.push({
      path: `maintenance_tickets/${id}`,
      data: {
        id,
        ownerId: o,
        propertyId: o,
        tenantId: t.id,
        tenantName: t.name,
        bedLabel: t.bedLabel,
        roomNumber: t.bedLabel.split('-')[0],
        category: tk.category,
        description: tk.description,
        status: tk.status,
        ...(tk.status === 'resolved'
          ? { resolvedBy: STAFF.uid, resolvedAt: ago((tk.hoursAgo - 6) * 3_600_000), resolutionNote: 'Fixed by the warden.' }
          : {}),
        createdAt: created,
        updatedAt: tk.status === 'open' ? created : ago(Math.max(1, tk.hoursAgo - 6) * 3_600_000),
      },
    });
  });

  // Notices.
  NOTICES.forEach((n, i) => {
    const id = `tour-notice-${i + 1}`;
    const ts = ago(n.daysAgo * DAY + 3 * 3_600_000);
    docs.push({
      path: `notices/${id}`,
      data: {
        id,
        ownerId: o,
        propertyId: o,
        title: n.title,
        body: n.body,
        audience: n.audience,
        pinned: n.pinned,
        publishedAt: ts,
        expiresAt: null,
        createdBy: o,
        createdByName: OWNER.name,
        readBy: [],
        deletedAt: null,
        createdAt: ts,
        updatedAt: ts,
      },
    });
  });

  // Visitors (today).
  VISITORS.forEach((v, i) => {
    const id = `tour-visitor-${i + 1}`;
    docs.push({
      path: `visitors/${id}`,
      data: {
        id,
        ownerId: o,
        propertyId: o,
        name: v.name,
        purpose: v.purpose,
        ...(v.visitingResident ? { visitingResident: v.visitingResident } : {}),
        ...(v.room ? { roomNumber: v.room } : {}),
        ...(v.phone ? { phone: v.phone } : {}),
        checkInAt: minutesAgo(v.minutesAgo),
        checkOutAt: v.out ? minutesAgo(v.minutesAgo - 25) : null,
        status: v.out ? 'out' : 'in',
        recordedBy: STAFF.uid,
        createdAt: minutesAgo(v.minutesAgo),
      },
    });
  });

  // Staff tasks.
  TASKS.forEach((tk, i) => {
    const id = `tour-task-${i + 1}`;
    const created = ago((3 + i) * DAY);
    docs.push({
      path: `staff_tasks/${id}`,
      data: {
        id,
        ownerId: o,
        propertyId: o,
        title: tk.title,
        note: tk.note,
        ...(tk.assigned ? { assignedToUid: STAFF.uid, assignedToName: STAFF.name } : {}),
        dueDate: isoDaysAgo(-tk.dueInDays),
        status: tk.done ? 'done' : 'open',
        ...(tk.done ? { completedBy: STAFF.uid, completedAt: ago(2 * DAY) } : {}),
        createdBy: o,
        deletedAt: null,
        createdAt: created,
        updatedAt: created,
      },
    });
  });

  // Room inventory.
  ASSETS.forEach((a, i) => {
    const id = `tour-asset-${i + 1}`;
    const purchaseDate = isoDaysAgo(a.purchase);
    docs.push({
      path: `assets/${id}`,
      data: {
        id,
        ownerId: o,
        propertyId: o,
        location: a.location,
        roomNumber: a.room,
        name: a.name,
        category: a.category,
        quantity: a.quantity,
        condition: a.condition,
        purchaseDate,
        warrantyUntil: a.warrantyDays === null ? null : isoDaysAgo(-a.warrantyDays),
        notes: null,
        history: [
          {
            at: new Date(Date.now() - a.purchase * DAY).toISOString(),
            by: o,
            byRole: 'owner',
            action: 'created',
            fromCondition: null,
            toCondition: 'good',
            fromQuantity: null,
            toQuantity: a.quantity,
            fields: null,
            note: null,
          },
          ...(a.condition !== 'good'
            ? [
                {
                  at: new Date(Date.now() - 9 * DAY).toISOString(),
                  by: STAFF.uid,
                  byRole: 'staff',
                  action: 'condition',
                  fromCondition: 'good',
                  toCondition: a.condition,
                  fromQuantity: null,
                  toQuantity: null,
                  fields: null,
                  note: a.condition === 'damaged' ? 'Hinge broken on one door' : 'Drum makes noise on spin',
                },
              ]
            : []),
        ],
        createdBy: o,
        deletedAt: null,
        createdAt: Timestamp.fromMillis(Date.now() - a.purchase * DAY),
        updatedAt: Timestamp.fromMillis(Date.now() - 9 * DAY),
      },
    });
  });

  // A short-stay guest in the annexe (bed held as `guest`).
  const guestBed = ANNEXE_BEDS.find((b) => b.label === 'A2-A')!;
  docs.push({
    path: 'guest_stays/tour-guest-1',
    data: {
      id: 'tour-guest-1',
      ownerId: o,
      propertyId: ANNEXE.id,
      bedId: guestBed.id,
      bedLabel: guestBed.label,
      roomNumber: guestBed.room,
      name: 'Sanjay Kulkarni',
      phone: '9823316604',
      checkInDate: isoDaysAgo(1),
      checkOutDate: isoDaysAgo(-2),
      nights: 3,
      billingMode: 'per_night',
      nightlyRatePaise: 80000,
      totalAmountPaise: 240000,
      amountPaidPaise: 240000,
      idProofType: 'aadhaar',
      notes: 'Attending an interview at Embassy TechVillage',
      status: 'active',
      recordedBy: STAFF.uid,
      createdAt: ago(DAY + 2 * 3_600_000),
    },
  });
  docs.push({
    path: `beds/${guestBed.id}`,
    data: { ...bedData(guestBed), status: 'guest', tenantName: 'Guest · Sanjay Kulkarni', tenantPhone: '9823316604' },
  });

  // A resident who moved out last month — deposit refund still pending.
  const movedBed = SRI_SAI_BEDS.find((b) => b.label === '203-B')!;
  const movedIn = shiftPeriod(period, -9);
  const movedOutDate = `${shiftPeriod(period, -1)}-28`;
  docs.push({
    path: 'tenants/tour-t-moved-yashwanth',
    data: {
      id: 'tour-t-moved-yashwanth',
      ownerId: o,
      propertyId: o,
      ownerName: OWNER.name,
      bedId: movedBed.id,
      bedLabel: movedBed.label,
      roomNumber: movedBed.room,
      name: 'Yashwanth Gowda',
      phone: '9611024587',
      phoneLast4: '4587',
      idProofType: 'aadhaar',
      emergencyContactName: 'Shivanna Gowda',
      emergencyContactPhone: '9611066102',
      emergencyContactRelation: 'Father',
      accountStatus: 'suspended',
      securityDepositPaise: 950000,
      depositPaidPaise: 0,
      monthlyRent: 9500,
      moveInDate: `${movedIn}-04`,
      moveOutDate: movedOutDate,
      deletedAt: null,
      createdAt: at(`${movedIn}-04`, 9),
      updatedAt: at(movedOutDate, 17),
    },
  });
  docs.push(
    {
      path: 'deposits/tour-dep-moved-in',
      data: {
        id: 'tour-dep-moved-in',
        ownerId: o,
        propertyId: o,
        tenantId: 'tour-t-moved-yashwanth',
        tenantName: 'Yashwanth Gowda',
        type: 'installment',
        amountPaise: 950000,
        reason: 'Security deposit at move-in',
        reference: utr('dep-moved'),
        recordedBy: o,
        createdAt: at(`${movedIn}-04`, 9, 30),
      },
    },
    {
      path: 'deposits/tour-dep-moved-ded',
      data: {
        id: 'tour-dep-moved-ded',
        ownerId: o,
        propertyId: o,
        tenantId: 'tour-t-moved-yashwanth',
        tenantName: 'Yashwanth Gowda',
        type: 'deduction',
        amountPaise: 150000,
        reason: 'Wall repainting + broken chair',
        recordedBy: o,
        createdAt: at(movedOutDate, 17),
      },
    },
    {
      path: 'deposits/tour-dep-moved-ref',
      data: {
        id: 'tour-dep-moved-ref',
        ownerId: o,
        propertyId: o,
        tenantId: 'tour-t-moved-yashwanth',
        tenantName: 'Yashwanth Gowda',
        type: 'refund',
        amountPaise: 800000,
        reason: 'Deposit refund after move-out',
        recordedBy: o,
        refundStatus: 'pending',
        createdAt: at(movedOutDate, 17, 5),
      },
    }
  );

  // Join requests: Tejas pending, Faizan accepted (with chat), Sneha completed at Lakshmi's.
  const tejasId = 'tour-jr-tejas';
  docs.push({
    path: `join_requests/${tejasId}`,
    data: {
      id: tejasId,
      propertyId: o,
      ownerId: o,
      residentId: RESIDENTS.tejas.uid,
      residentName: RESIDENTS.tejas.name,
      residentPhone: RESIDENTS.tejas.phone,
      message:
        'Hi, I start at a startup in HSR Layout next week. Looking for a 2-sharing room with food. Can move in on the 15th.',
      preferredSharing: '2',
      preferredMoveIn: isoDaysAgo(-10),
      status: 'pending',
      unreadOwner: 0,
      unreadResident: 0,
      createdAt: minutesAgo(190),
      updatedAt: minutesAgo(190),
    },
  });
  const faizanId = 'tour-jr-faizan';
  const lastMsg = FAIZAN_CHAT[FAIZAN_CHAT.length - 1];
  docs.push({
    path: `join_requests/${faizanId}`,
    data: {
      id: faizanId,
      propertyId: o,
      ownerId: o,
      residentId: RESIDENTS.faizan.uid,
      residentName: RESIDENTS.faizan.name,
      residentPhone: RESIDENTS.faizan.phone,
      message: 'Looking for a room from the 1st of next month. Vegetarian food is fine.',
      preferredSharing: '3',
      preferredMoveIn: `${shiftPeriod(period, 1)}-01`,
      status: 'accepted',
      acceptedAt: minutesAgo(1445),
      reviewedAt: minutesAgo(1445),
      reviewedBy: o,
      lastMessageAt: minutesAgo(lastMsg.minutesAgo),
      lastMessageBy: lastMsg.from,
      unreadOwner: 0,
      unreadResident: 1,
      createdAt: minutesAgo(1560),
      updatedAt: minutesAgo(lastMsg.minutesAgo),
    },
  });
  FAIZAN_CHAT.forEach((m, i) => {
    docs.push({
      path: `join_requests/${faizanId}/messages/tour-msg-${i + 1}`,
      data: {
        id: `tour-msg-${i + 1}`,
        from: m.from,
        senderUid: m.from === 'owner' ? o : RESIDENTS.faizan.uid,
        text: m.text,
        createdAt: minutesAgo(m.minutesAgo),
      },
    });
  });
  const sneha = LAKSHMI_TENANTS.find((t) => t.id === 'tour-t-sneha')!;
  docs.push({
    path: 'join_requests/tour-jr-sneha',
    data: {
      id: 'tour-jr-sneha',
      propertyId: OWNER2.uid,
      ownerId: OWNER2.uid,
      residentId: RESIDENTS.sneha.uid,
      residentName: RESIDENTS.sneha.name,
      residentPhone: RESIDENTS.sneha.phone,
      message: 'Working at a company in Hitec City, need a safe ladies hostel close by.',
      preferredSharing: '3',
      status: 'completed',
      tenantId: sneha.id,
      bedId: LAKSHMI_BEDS.find((b) => b.label === sneha.bedLabel)!.id,
      roomNumber: 'G1',
      bedLabel: sneha.bedLabel,
      unreadOwner: 0,
      unreadResident: 0,
      closedAt: ago(150 * DAY),
      createdAt: ago(156 * DAY),
      updatedAt: ago(150 * DAY),
    },
  });

  // Reviews + staff rating.
  let sum = 0;
  REVIEWS.forEach((r) => {
    sum += r.rating;
    docs.push({
      path: `pg_reviews/${o}_${r.reviewerUid}`,
      data: {
        id: `${o}_${r.reviewerUid}`,
        ownerId: o,
        propertyId: o,
        reviewerUid: r.reviewerUid,
        reviewerRole: 'resident',
        reviewerName: r.name,
        rating: r.rating,
        text: r.text,
        hidden: false,
        createdAt: ago(r.daysAgo * DAY),
        updatedAt: ago(r.daysAgo * DAY),
      },
    });
  });
  docs.push({ path: `properties/${o}`, data: { reviewAgg: { count: REVIEWS.length, sum } } }); // merged below
  docs.push({
    path: `staff_ratings/${STAFF.uid}_${RESIDENTS.arjun.uid}`,
    data: {
      id: `${STAFF.uid}_${RESIDENTS.arjun.uid}`,
      staffUid: STAFF.uid,
      ownerId: o,
      reviewerUid: RESIDENTS.arjun.uid,
      reviewerName: RESIDENTS.arjun.name,
      rating: 5,
      note: 'Always helpful — fixed my cupboard lock the same day.',
      createdAt: ago(14 * DAY),
      updatedAt: ago(14 * DAY),
    },
  });

  // Owner ⇄ platform support chat.
  const lastSup = SUPPORT_CHAT[SUPPORT_CHAT.length - 1];
  docs.push({
    path: `support_threads/${o}`,
    data: {
      id: o,
      ownerId: o,
      ownerName: OWNER.name,
      pgName: OWNER.pgName,
      lastMessage: lastSup.text.slice(0, 120),
      lastSender: lastSup.sender,
      lastAt: minutesAgo(lastSup.minutesAgo),
      unreadForAdmin: 1,
      unreadForOwner: 0,
      createdAt: minutesAgo(SUPPORT_CHAT[0].minutesAgo),
    },
  });
  SUPPORT_CHAT.forEach((m, i) => {
    docs.push({
      path: `support_threads/${o}/messages/tour-sup-${i + 1}`,
      data: {
        id: `tour-sup-${i + 1}`,
        threadId: o,
        sender: m.sender,
        senderUid: m.sender === 'owner' ? o : ADMIN.uid,
        text: m.text,
        createdAt: minutesAgo(m.minutesAgo),
      },
    });
  });

  // Lakshmi asks to upgrade to Growth (admin approves it in the tour).
  docs.push({
    path: 'subscription_requests/tour-sub-lakshmi',
    data: {
      id: 'tour-sub-lakshmi',
      ownerId: OWNER2.uid,
      requestedPlan: 'growth',
      billingCycle: 'monthly',
      amountPaise: 99900,
      utrReference: utr('sub-lakshmi'),
      status: 'pending',
      createdAt: minutesAgo(320),
    },
  });

  // In-app notifications.
  const notif = (
    id: string,
    recipientUid: string,
    role: string,
    type: string,
    title: string,
    body: string,
    url: string,
    mins: number,
    ownerId = o,
    read = false
  ) => ({
    path: `notifications/${id}`,
    data: {
      id,
      recipientUid,
      recipientRole: role,
      type,
      title,
      body,
      url,
      read,
      readAt: null,
      ownerId,
      createdAt: minutesAgo(mins),
    },
  });
  docs.push(
    notif(
      'tour-n-1',
      o,
      'owner',
      'join_request',
      'New request to join',
      `${RESIDENTS.tejas.name} wants to join ${OWNER.pgName}.`,
      `/requests?id=${tejasId}`,
      190
    ),
    notif(
      'tour-n-2',
      o,
      'owner',
      'rent_paid',
      'Payment to verify',
      `Siddharth Rao submitted UPI reference for ${period}.`,
      '/beds?status=verify',
      260
    ),
    notif(
      'tour-n-3',
      o,
      'owner',
      'maintenance',
      'New maintenance request',
      'Mohammed Irfan: Geyser in the 102 bathroom is not heating.',
      '/maintenance',
      300,
      o,
      true
    ),
    notif(
      'tour-n-4',
      RESIDENTS.arjun.uid,
      'resident',
      'notice',
      NOTICES[0].title,
      NOTICES[0].body,
      '/resident/tenancy/tour-t-arjun',
      1500
    ),
    notif(
      'tour-n-5',
      RESIDENTS.arjun.uid,
      'resident',
      'rent_paid',
      'Rent payment confirmed',
      `Your rent for ${shiftPeriod(period, -1)} was confirmed by ${OWNER.pgName}.`,
      '/resident/tenancy/tour-t-arjun',
      40000,
      o,
      true
    ),
    notif(
      'tour-n-6',
      RESIDENTS.faizan.uid,
      'resident',
      'join_request',
      'Request accepted',
      `${OWNER.pgName} accepted your request. Chat with the owner to agree on a room.`,
      `/resident/requests?id=${faizanId}`,
      1445
    )
  );

  // System log entries (events + one technical error for the Inspect drawer).
  const ev = (
    id: string,
    category: string,
    level: string,
    message: string,
    mins: number,
    extra: Record<string, unknown> = {}
  ) => ({
    path: `system_logs/${id}`,
    data: {
      level,
      source: 'server',
      kind: 'event',
      category,
      message,
      ownerId: o,
      actorUid: o,
      targetId: null,
      amountPaise: null,
      details: null,
      createdAt: minutesAgo(mins),
      timestampIso: new Date(Date.now() - mins * 60_000).toISOString(),
      ...extra,
    },
  });
  docs.push(
    ev('tour-log-1', 'payment', 'info', `Rent confirmed for Rohit Verma (101-A) · ${period}`, 600, { amountPaise: 950000 }),
    ev('tour-log-2', 'tenant', 'info', 'Resident Nikhil Bhat moved in to Bed 203-B', 30 * 24 * 60),
    ev('tour-log-3', 'security', 'warn', 'Portal PIN lockout after 5 wrong attempts', 2200),
    {
      path: 'system_logs/tour-log-4',
      data: {
        level: 'error',
        source: 'client',
        kind: 'log',
        message: "TypeError: Cannot read properties of undefined (reading 'roomNumber')",
        code: 'CLIENT_ERROR',
        route: '/beds',
        details: null,
        stack:
          "TypeError: Cannot read properties of undefined (reading 'roomNumber')\n    at BedCard (BedCard.tsx:88:31)\n    at renderWithHooks (react-dom.development.js:15486:18)",
        userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',
        requestId: 'req_7f3a9c21e4',
        ownerId: o,
        createdAt: minutesAgo(75),
        timestampIso: new Date(Date.now() - 75 * 60_000).toISOString(),
      },
    }
  );
  return docs;
}

function expense(id: string, category: string, amountRupees: number, vendor: string, note: string, date: string) {
  return {
    id,
    ownerId: OWNER.uid,
    propertyId: OWNER.uid,
    category,
    amountPaise: amountRupees * 100,
    note,
    vendor,
    date,
    period: date.slice(0, 7),
    recordedBy: OWNER.uid,
    deletedAt: null,
    createdAt: at(date, 18),
  };
}

// ---------------------------------------------------------------------------
// Reset + write
// ---------------------------------------------------------------------------
const TOUR_OWNERS = [OWNER.uid, OWNER2.uid];
const TOUR_UIDS = [ADMIN.uid, SUPPORT_ADMIN.uid, OWNER.uid, OWNER2.uid, STAFF.uid, ...Object.values(RESIDENTS).map((r) => r.uid)];
const SIGNUP_EMAILS = [NEW_RESIDENT.email, JOINER.email];

async function wipe(db: Firestore, auth: Auth) {
  // Accounts the tour creates through the UI (unknown uids) — find them by email.
  const signupUids: string[] = [];
  for (const email of SIGNUP_EMAILS) {
    const u = await auth.getUserByEmail(email).catch(() => null);
    if (u) {
      signupUids.push(u.uid);
      await auth.deleteUser(u.uid);
    }
  }
  const allUids = [...TOUR_UIDS, ...signupUids];

  for (const col of await db.listCollections()) {
    for (const [field, values] of [
      ['ownerId', TOUR_OWNERS],
      ['recipientUid', allUids],
      ['residentId', allUids],
    ] as const) {
      for (let i = 0; i < values.length; i += 10) {
        for (;;) {
          const snap = await col
            .where(field, 'in', values.slice(i, i + 10))
            .limit(200)
            .get();
          if (snap.empty) break;
          await Promise.all(snap.docs.map((d) => db.recursiveDelete(d.ref)));
        }
      }
    }
  }
  const byId = [
    ...TOUR_OWNERS.flatMap((u) => [`owners/${u}`, `properties/${u}`, `support_threads/${u}`]),
    `properties/${ANNEXE.id}`,
    ...allUids.flatMap((u) => [`residents/${u}`, `admin_users/${u}`, `staff/${u}`]),
    ...[...SRI_SAI_TENANTS, ...ANNEXE_TENANTS, ...LAKSHMI_TENANTS].map((t) => `portal_lockouts/${sha256(t.token)}`),
  ];
  await Promise.all(byId.map((p) => db.recursiveDelete(db.doc(p))));
  // system_logs written without ownerId use fixed `tour-log-*` ids.
  const logs = await db
    .collection('system_logs')
    .where(FieldPath.documentId(), '>=', 'tour-log-')
    .where(FieldPath.documentId(), '<', 'tour-log-')
    .get();
  await Promise.all(logs.docs.map((d) => d.ref.delete()));
  await resetRateLimits(db);
}

/** Every local request shares 127.0.0.1, so reset the login/portal buckets before a run. */
export async function resetRateLimits(db: Firestore) {
  for (const prefix of ['rl:_api_auth_session:', 'rl:_api_portal_', 'rl:_api_resident_']) {
    const snap = await db
      .collection('rate_limits')
      .where(FieldPath.documentId(), '>=', prefix)
      .where(FieldPath.documentId(), '<', `${prefix}`)
      .get();
    await Promise.all(snap.docs.map((d) => d.ref.delete()));
  }
}

async function createUsers(auth: Auth) {
  const users: Array<{ uid: string; email: string; name: string; phone?: string; claims: Record<string, unknown> | null }> = [
    { uid: ADMIN.uid, email: ADMIN.email, name: ADMIN.name, claims: { admin: true } },
    { uid: SUPPORT_ADMIN.uid, email: SUPPORT_ADMIN.email, name: SUPPORT_ADMIN.name, claims: { admin: true } },
    { uid: OWNER.uid, email: OWNER.email, name: OWNER.name, claims: null },
    { uid: OWNER2.uid, email: OWNER2.email, name: OWNER2.name, claims: null },
    { uid: STAFF.uid, email: STAFF.email, name: STAFF.name, claims: { role: 'staff', ownerId: OWNER.uid, suspended: false } },
    ...Object.values(RESIDENTS).map((r) => ({ uid: r.uid, email: r.email, name: r.name, claims: { role: 'resident' } })),
  ];
  for (const u of users) {
    await auth.deleteUser(u.uid).catch(() => {});
    await auth.createUser({ uid: u.uid, email: u.email, password: TOUR_PASSWORD, displayName: u.name, emailVerified: true });
    if (u.claims) await auth.setCustomUserClaims(u.uid, u.claims);
  }
}

function accountDocs(): Doc[] {
  const now = Timestamp.now();
  return [
    {
      path: `admin_users/${ADMIN.uid}`,
      data: {
        id: ADMIN.uid,
        email: ADMIN.email,
        name: ADMIN.name,
        role: 'super',
        permissions: [],
        accountStatus: 'active',
        createdBy: 'cli_bootstrap',
        createdAt: ago(500 * DAY),
        updatedAt: now,
      },
    },
    {
      path: `admin_users/${SUPPORT_ADMIN.uid}`,
      data: {
        id: SUPPORT_ADMIN.uid,
        email: SUPPORT_ADMIN.email,
        name: SUPPORT_ADMIN.name,
        role: 'admin',
        permissions: ['platform.view', 'support.manage'],
        accountStatus: 'active',
        createdBy: ADMIN.uid,
        createdAt: ago(120 * DAY),
        updatedAt: now,
      },
    },
    ...Object.values(RESIDENTS).map((r, i) => ({
      path: `residents/${r.uid}`,
      data: { id: r.uid, name: r.name, phone: r.phone, email: r.email, createdAt: ago((200 - i * 40) * DAY), updatedAt: now },
    })),
  ];
}

async function writeAll(db: Firestore, docs: Doc[]) {
  // Later docs for the same path MERGE into earlier ones (e.g. reviewAgg onto a property).
  const merged = new Map<string, Record<string, unknown>>();
  for (const d of docs) merged.set(d.path, { ...(merged.get(d.path) ?? {}), ...d.data });
  const entries = [...merged.entries()];
  for (let i = 0; i < entries.length; i += 400) {
    const batch = db.batch();
    for (const [p, data] of entries.slice(i, i + 400)) batch.set(db.doc(p), data);
    await batch.commit();
  }
  return entries.length;
}

export function credentialsMarkdown(baseUrl: string) {
  const rows = [
    ['Super admin', ADMIN.name, ADMIN.email, `${baseUrl}/admin`],
    ['Admin (support only)', SUPPORT_ADMIN.name, SUPPORT_ADMIN.email, `${baseUrl}/admin`],
    ['Owner (2 PGs)', `${OWNER.name} — ${OWNER.pgName}`, OWNER.email, `${baseUrl}/login`],
    ['Owner (free plan)', `${OWNER2.name} — ${OWNER2.pgName}`, OWNER2.email, `${baseUrl}/login`],
    ['Warden', `${STAFF.name} (${OWNER.pgName})`, STAFF.email, `${baseUrl}/login`],
    ['Resident (has a stay)', RESIDENTS.arjun.name, RESIDENTS.arjun.email, `${baseUrl}/login`],
    ['Resident (request pending)', RESIDENTS.tejas.name, RESIDENTS.tejas.email, `${baseUrl}/login`],
    ['Resident (request accepted, chatting)', RESIDENTS.faizan.name, RESIDENTS.faizan.email, `${baseUrl}/login`],
    ['Resident (other PG)', RESIDENTS.sneha.name, RESIDENTS.sneha.email, `${baseUrl}/login`],
  ];
  return [
    '# App tour — mock accounts',
    '',
    `All accounts use the password **${TOUR_PASSWORD}** (local emulator only).`,
    '',
    '| Role | Who | Email | Sign in at |',
    '|---|---|---|---|',
    ...rows.map((r) => `| ${r.join(' | ')} |`),
    '',
    '## Resident passes (no account needed)',
    '',
    '| Resident | Bed | Pass link | PIN |',
    '|---|---|---|---|',
    ...[PORTAL_STAY, LINKABLE_STAY].map((t) => `| ${t.name} | ${t.bedLabel} | ${baseUrl}/t/${t.token} | ${t.phone.slice(-4)} |`),
    '',
    `Data is "as of" ${todayISO()} — rent periods, due dates and overdue ages follow the real calendar.`,
    '',
  ].join('\n');
}

export async function seedTour(): Promise<{ docs: number }> {
  for (const v of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST'] as const) {
    if (!LOOPBACK.test(process.env[v]!)) throw new Error(`${v} must point at a local emulator (got ${process.env[v]})`);
  }
  const app = initializeApp({ projectId: TOUR_PROJECT_ID }, `tour-seed-${Date.now()}`);
  const db = getFirestore(app);
  const auth = getAuth(app);
  try {
    await wipe(db, auth);
    await createUsers(auth);
    const docs: Doc[] = [
      ...accountDocs(),
      ...buildOwnerWorld({
        owner: OWNER,
        plan: 'growth',
        category: 'gents',
        properties: [
          {
            id: OWNER.uid,
            pgName: OWNER.pgName,
            pgAddress: OWNER.pgAddress,
            city: OWNER.city,
            area: OWNER.area,
            listed: true,
            primary: true,
          },
          { ...ANNEXE, listed: false, primary: false },
        ],
        beds: [...SRI_SAI_BEDS, ...ANNEXE_BEDS],
        tenants: [...SRI_SAI_TENANTS, ...ANNEXE_TENANTS],
      }),
      ...buildOwnerWorld({
        owner: OWNER2,
        plan: 'free',
        category: 'ladies',
        properties: [
          {
            id: OWNER2.uid,
            pgName: OWNER2.pgName,
            pgAddress: OWNER2.pgAddress,
            city: OWNER2.city,
            area: OWNER2.area,
            listed: true,
            primary: true,
          },
        ],
        beds: LAKSHMI_BEDS,
        tenants: LAKSHMI_TENANTS,
      }),
      ...buildOperations(),
    ];
    const n = await writeAll(db, docs);
    return { docs: n };
  } finally {
    await deleteApp(app);
  }
}

/** Playwright globalSetup: seed, then write the credentials sheet next to the report. */
export default async function globalSetup() {
  const started = Date.now();
  // Fresh results for every run (the HTML report folder is replaced by Playwright itself).
  for (const p of ['steps.jsonl', 'summary.md', 'screens', '.auth'])
    rmSync(path.join(TOUR_OUT, p), { recursive: true, force: true });
  const { docs } = await seedTour();
  mkdirSync(TOUR_AUTH_DIR, { recursive: true });
  const baseUrl = process.env.TOUR_BASE_URL || 'http://localhost:5000';
  writeFileSync(path.join(TOUR_OUT, 'credentials.md'), credentialsMarkdown(baseUrl));
  console.log(
    `\n[tour] Seeded ${docs} documents into project "${TOUR_PROJECT_ID}" in ${((Date.now() - started) / 1000).toFixed(1)}s`
  );
  console.log(`[tour] Mock logins: ${path.join(TOUR_OUT, 'credentials.md')}\n`);
}
