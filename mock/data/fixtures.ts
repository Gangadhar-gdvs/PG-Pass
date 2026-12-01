/**
 * The complete mock scenario as faithful Firestore documents.
 *
 * These mirror the exact field shapes written by the real services (owners,
 * beds, tenants, rent_records, staff, residents, admin_users, properties,
 * deposits, maintenance_tickets, notices, visitors, guest_stays, expenses,
 * notifications, subscription_requests, portal_tokens). Amounts are in paise
 * (matching the app's money convention). Timestamps/periods derive from the real
 * clock at seed time (see ./time).
 *
 * Two owners (A and B) exist specifically so the flow runners can prove that one
 * owner can never read or mutate the other's data.
 */
import { IDS } from './ids';
import { now, daysFromNow, currentPeriod, shiftPeriod, dueDate, isoDaysAgo } from './time';
import { ACCOUNT_STATUS, PLAN_TIER, RENT_STATUS, BED_STATUS } from '@/lib/constants/status';
import { ADMIN_ROLE, ALL_ADMIN_PERMISSIONS, DEFAULT_STAFF_PERMISSIONS } from '@/lib/constants/permissions';
import { hashToken } from '@/lib/server/security/tokens';

const PERIOD = currentPeriod();
const LAST_PERIOD = shiftPeriod(PERIOD, -1);

/** A Firestore write: collection + docId + data. The seed applies these in order. */
export interface SeedDoc {
  collection: string;
  id: string;
  data: Record<string, unknown>;
}

/** An Auth user to create in the emulator, with its custom claims. */
export interface SeedUser {
  uid: string;
  email?: string;
  phoneNumber?: string; // E.164
  displayName?: string;
  claims: Record<string, unknown>;
}

// --------------------------------------------------------------------------
// AUTH USERS + CLAIMS
// --------------------------------------------------------------------------
export const users: SeedUser[] = [
  {
    uid: IDS.admin.uid,
    email: IDS.admin.email,
    displayName: 'Platform Admin',
    claims: { admin: true },
  },
  {
    uid: IDS.ownerA.uid,
    email: IDS.ownerA.email,
    phoneNumber: `+91${IDS.ownerA.phone}`,
    displayName: 'Ramesh Kumar',
    claims: { role: 'owner', suspended: false },
  },
  {
    uid: IDS.ownerB.uid,
    email: IDS.ownerB.email,
    phoneNumber: `+91${IDS.ownerB.phone}`,
    displayName: 'Anita Sharma',
    claims: { role: 'owner', suspended: false },
  },
  {
    uid: IDS.staffA.uid,
    email: IDS.staffA.email,
    phoneNumber: `+91${IDS.staffA.phone}`,
    displayName: 'Suresh Warden',
    claims: { role: 'staff', ownerId: IDS.ownerA.uid, suspended: false },
  },
  {
    uid: IDS.residentA1.uid,
    email: IDS.residentA1.email,
    phoneNumber: `+91${IDS.residentA1.phone}`,
    displayName: 'Vikram Resident',
    claims: { role: 'resident', suspended: false },
  },
  {
    uid: IDS.residentA2.uid,
    email: IDS.residentA2.email,
    phoneNumber: `+91${IDS.residentA2.phone}`,
    displayName: 'Priya Resident',
    claims: { role: 'resident', suspended: false },
  },
  {
    uid: IDS.residentB1.uid,
    email: IDS.residentB1.email,
    phoneNumber: `+91${IDS.residentB1.phone}`,
    displayName: 'Rahul Resident',
    claims: { role: 'resident', suspended: false },
  },
];

// --------------------------------------------------------------------------
// Raw portal tokens (the resident flow needs the RAW value; only the hash is
// stored server-side). PIN = last 4 digits of the tenant's phone.
// --------------------------------------------------------------------------
export const PORTAL_TOKEN_A1 = 'mock-portal-token-a1-xxxxxxxxxxxx';
export const PORTAL_TOKEN_B1 = 'mock-portal-token-b1-xxxxxxxxxxxx';

// Tenant doc ids are fixed so rent records / deposits / portal tokens can point
// at them deterministically.
const TENANT_A1 = 'mock-tenant-a1';
const TENANT_A2 = 'mock-tenant-a2';
const TENANT_A3 = 'mock-tenant-a3';
const TENANT_B1 = 'mock-tenant-b1';

const BED_A1 = 'mock-bed-a1';
const BED_A2 = 'mock-bed-a2';
const BED_A3 = 'mock-bed-a3';
const BED_A4 = 'mock-bed-a4-vacant';
const BED_B1 = 'mock-bed-b1';

/** Rent record id convention used across the app: `${tenantId}_${period}`. */
const rentId = (tenantId: string, period: string) => `${tenantId}_${period}`;

function ownerDoc(
  uid: string,
  name: string,
  email: string,
  phone: string,
  pgName: string
): SeedDoc {
  return {
    collection: 'owners',
    id: uid,
    data: {
      id: uid,
      name,
      email,
      phone,
      pgName,
      pgAddress: '2nd Cross, HSR Layout, Bengaluru 560102',
      city: 'Bengaluru',
      area: 'HSR Layout',
      upiId: `${name.split(' ')[0].toLowerCase()}@okaxis`,
      upiMerchantName: pgName,
      accountStatus: ACCOUNT_STATUS.ACTIVE,
      plan: PLAN_TIER.GROWTH,
      subscriptionExpiresAt: daysFromNow(60),
      maxBeds: 100,
      maxTenants: 100,
      maxPhotos: 500,
      maxStaff: 1,
      nextReceiptSeq: 3,
      rentDueDay: 5,
      lateFeePerDayPaise: 2000, // ₹20/day
      lateFeeGraceDays: 3,
      pgCategory: 'coliving',
      foodPlan: '2_meals',
      createdAt: daysFromNow(-200),
      updatedAt: now(),
    },
  };
}

function propertyDoc(ownerId: string, pgName: string): SeedDoc {
  // PRIMARY property's id equals the owner's uid (per the Property type).
  return {
    collection: 'properties',
    id: ownerId,
    data: {
      id: ownerId,
      ownerId,
      isPrimary: true,
      pgName,
      city: 'Bengaluru',
      area: 'HSR Layout',
      isListed: true,
      pgCategory: 'coliving',
      rentDueDay: 5,
      nextReceiptSeq: 3,
      createdAt: daysFromNow(-200),
      updatedAt: now(),
    },
  };
}

function bedDoc(
  id: string,
  ownerId: string,
  floor: number,
  room: string,
  label: string,
  rentPaise: number,
  status: string,
  tenant?: { id: string; name: string; phone: string }
): SeedDoc {
  return {
    collection: 'beds',
    id,
    data: {
      id,
      ownerId,
      propertyId: ownerId,
      floor,
      roomNumber: room,
      bedLabel: label,
      rentAmountPaise: rentPaise,
      monthlyRent: rentPaise / 100,
      status,
      sharingType: '2',
      acType: 'non-ac',
      tenantId: tenant?.id,
      tenantName: tenant?.name,
      tenantPhone: tenant?.phone,
      deletedAt: null,
      createdAt: daysFromNow(-200),
      updatedAt: now(),
    },
  };
}

function tenantDoc(
  id: string,
  ownerId: string,
  ownerName: string,
  bedId: string,
  room: string,
  label: string,
  name: string,
  phone: string,
  rentPaise: number,
  rawToken: string,
  email?: string,
  /** The resident app account this stay is linked to (per-stay link). */
  residentUid?: string
): SeedDoc {
  const phoneLast4 = phone.slice(-4);
  return {
    collection: 'tenants',
    id,
    data: {
      id,
      ownerId,
      propertyId: ownerId,
      ownerName,
      bedId,
      roomNumber: room,
      bedLabel: label,
      name,
      phone,
      phoneLast4,
      email,
      ...(residentUid ? { residentUid } : {}),
      idProofType: 'aadhaar',
      accountStatus: ACCOUNT_STATUS.ACTIVE,
      securityDepositPaise: rentPaise, // one month deposit
      depositPaidPaise: rentPaise,
      moveInDate: isoDaysAgo(90),
      deletedAt: null,
      token: rawToken,
      createdAt: daysFromNow(-90),
      updatedAt: now(),
    },
  };
}

function rentDoc(
  tenantId: string,
  ownerId: string,
  period: string,
  tenantName: string,
  bedId: string,
  bedLabel: string,
  room: string,
  rentPaise: number,
  status: string,
  opts: { paidPaise?: number; overdueDays?: number; reference?: string } = {}
): SeedDoc {
  const paid = opts.paidPaise ?? (status === RENT_STATUS.PAID ? rentPaise : 0);
  return {
    collection: 'rent_records',
    id: rentId(tenantId, period),
    data: {
      id: rentId(tenantId, period),
      ownerId,
      propertyId: ownerId,
      tenantId,
      tenantName,
      bedId,
      bedLabel,
      roomNumber: room,
      period,
      lineItems: [{ label: 'Monthly Rent', amountPaise: rentPaise }],
      amountDuePaise: rentPaise,
      amountPaidPaise: paid,
      amount: rentPaise / 100,
      status,
      dueDate: opts.overdueDays
        ? isoDaysAgo(opts.overdueDays)
        : dueDate(period, 5),
      paymentReference: opts.reference,
      paidDate: status === RENT_STATUS.PAID ? isoDaysAgo(2) : undefined,
      receiptNumber: status === RENT_STATUS.PAID ? 1 : undefined,
      createdAt: daysFromNow(-10),
      updatedAt: now(),
    },
  };
}

// --------------------------------------------------------------------------
// FIRESTORE DOCUMENTS
// --------------------------------------------------------------------------
export const docs: SeedDoc[] = [
  // ---- Platform admin ----
  {
    collection: 'admin_users',
    id: IDS.admin.uid,
    data: {
      id: IDS.admin.uid,
      email: IDS.admin.email,
      name: 'Platform Admin',
      role: ADMIN_ROLE.SUPER,
      permissions: ALL_ADMIN_PERMISSIONS,
      accountStatus: 'active',
      createdAt: daysFromNow(-300),
    },
  },

  // ---- OWNER A (fully populated) ----
  ownerDoc(IDS.ownerA.uid, 'Ramesh Kumar', IDS.ownerA.email, IDS.ownerA.phone, 'Sunrise Coliving'),
  propertyDoc(IDS.ownerA.uid, 'Sunrise Coliving'),

  // Staff of owner A
  {
    collection: 'staff',
    id: IDS.staffA.uid,
    data: {
      id: IDS.staffA.uid,
      ownerId: IDS.ownerA.uid,
      name: 'Suresh Warden',
      email: IDS.staffA.email,
      phone: IDS.staffA.phone,
      role: 'warden',
      accountStatus: ACCOUNT_STATUS.ACTIVE,
      permissions: DEFAULT_STAFF_PERMISSIONS,
      invitedBy: IDS.ownerA.uid,
      createdAt: daysFromNow(-120),
      updatedAt: now(),
    },
  },

  // Beds of owner A (3 occupied + 1 vacant)
  bedDoc(BED_A1, IDS.ownerA.uid, 1, '101', 'A', 1200000, BED_STATUS.OCCUPIED, {
    id: TENANT_A1,
    name: 'Vikram Singh',
    phone: IDS.residentA1.phone,
  }),
  bedDoc(BED_A2, IDS.ownerA.uid, 1, '101', 'B', 1200000, BED_STATUS.OCCUPIED, {
    id: TENANT_A2,
    name: 'Priya Nair',
    phone: IDS.residentA2.phone,
  }),
  bedDoc(BED_A3, IDS.ownerA.uid, 2, '201', 'A', 1000000, BED_STATUS.OCCUPIED, {
    id: TENANT_A3,
    name: 'Mohan Das',
    phone: IDS.residentA3.phone,
  }),
  bedDoc(BED_A4, IDS.ownerA.uid, 2, '201', 'B', 1000000, BED_STATUS.VACANT),

  // Tenants of owner A
  tenantDoc(TENANT_A1, IDS.ownerA.uid, 'Ramesh Kumar', BED_A1, '101', 'A', 'Vikram Singh', IDS.residentA1.phone, 1200000, PORTAL_TOKEN_A1, IDS.residentA1.email, IDS.residentA1.uid),
  tenantDoc(TENANT_A2, IDS.ownerA.uid, 'Ramesh Kumar', BED_A2, '101', 'B', 'Priya Nair', IDS.residentA2.phone, 1200000, 'mock-portal-token-a2', IDS.residentA2.email, IDS.residentA2.uid),
  tenantDoc(TENANT_A3, IDS.ownerA.uid, 'Ramesh Kumar', BED_A3, '201', 'A', 'Mohan Das', IDS.residentA3.phone, 1000000, 'mock-portal-token-a3'),

  // Rent of owner A — every status + an overdue + last month paid
  rentDoc(TENANT_A1, IDS.ownerA.uid, PERIOD, 'Vikram Singh', BED_A1, 'A', '101', 1200000, RENT_STATUS.PAID, { reference: 'UTR123456789012' }),
  rentDoc(TENANT_A1, IDS.ownerA.uid, LAST_PERIOD, 'Vikram Singh', BED_A1, 'A', '101', 1200000, RENT_STATUS.PAID, { reference: 'UTR000000000001' }),
  rentDoc(TENANT_A2, IDS.ownerA.uid, PERIOD, 'Priya Nair', BED_A2, 'B', '101', 1200000, RENT_STATUS.VERIFY, { reference: 'UTR987654321098' }),
  rentDoc(TENANT_A3, IDS.ownerA.uid, PERIOD, 'Mohan Das', BED_A3, 'A', '201', 1000000, RENT_STATUS.PENDING, { overdueDays: 12 }),

  // Deposits ledger for owner A tenant A1
  {
    collection: 'deposits',
    id: 'mock-deposit-a1',
    data: {
      id: 'mock-deposit-a1',
      ownerId: IDS.ownerA.uid,
      tenantId: TENANT_A1,
      amountPaise: 1200000,
      type: 'collected',
      note: 'Security deposit at move-in',
      createdAt: daysFromNow(-90),
    },
  },

  // Maintenance ticket (open) for owner A
  {
    collection: 'maintenance_tickets',
    id: 'mock-maint-a1',
    data: {
      id: 'mock-maint-a1',
      ownerId: IDS.ownerA.uid,
      propertyId: IDS.ownerA.uid,
      bedId: BED_A2,
      roomNumber: '101',
      title: 'Geyser not heating',
      description: 'Hot water unavailable in room 101 bathroom.',
      category: 'plumbing',
      priority: 'high',
      status: 'open',
      raisedBy: TENANT_A2,
      raisedByName: 'Priya Nair',
      createdAt: daysFromNow(-2),
      updatedAt: now(),
    },
  },

  // Notice (broadcast) for owner A
  {
    collection: 'notices',
    id: 'mock-notice-a1',
    data: {
      id: 'mock-notice-a1',
      ownerId: IDS.ownerA.uid,
      propertyId: IDS.ownerA.uid,
      title: 'Water tank cleaning Sunday',
      body: 'Water supply will be off 10am–12pm on Sunday for tank cleaning.',
      audience: 'all',
      createdBy: IDS.ownerA.uid,
      createdAt: daysFromNow(-1),
      updatedAt: now(),
    },
  },

  // Visitor log for owner A
  {
    collection: 'visitors',
    id: 'mock-visitor-a1',
    data: {
      id: 'mock-visitor-a1',
      ownerId: IDS.ownerA.uid,
      propertyId: IDS.ownerA.uid,
      name: 'Delivery - Amazon',
      phone: '9898989898',
      visitingTenantId: TENANT_A1,
      purpose: 'Package delivery',
      status: 'in',
      checkInAt: daysFromNow(-0.1),
      createdAt: daysFromNow(-0.1),
    },
  },

  // Guest stay (short-stay) for owner A on the vacant bed
  {
    collection: 'guest_stays',
    id: 'mock-guest-a1',
    data: {
      id: 'mock-guest-a1',
      ownerId: IDS.ownerA.uid,
      propertyId: IDS.ownerA.uid,
      bedId: BED_A4,
      bedLabel: 'B',
      roomNumber: '201',
      name: 'Arjun (guest)',
      phone: '9797979797',
      checkInDate: isoDaysAgo(1),
      checkOutDate: isoDaysAgo(-2),
      nights: 3,
      billingMode: 'per_night',
      nightlyRatePaise: 50000,
      totalAmountPaise: 150000,
      amountPaidPaise: 150000,
      status: 'active',
      recordedBy: IDS.ownerA.uid,
      createdAt: daysFromNow(-1),
    },
  },

  // Expense for owner A
  {
    collection: 'expenses',
    id: 'mock-expense-a1',
    data: {
      id: 'mock-expense-a1',
      ownerId: IDS.ownerA.uid,
      propertyId: IDS.ownerA.uid,
      category: 'utilities',
      label: 'Electricity bill',
      amountPaise: 850000,
      spentOn: isoDaysAgo(5),
      createdBy: IDS.ownerA.uid,
      createdAt: daysFromNow(-5),
    },
  },

  // In-app user notification for owner A
  {
    collection: 'notifications',
    id: 'mock-notif-a1',
    data: {
      id: 'mock-notif-a1',
      recipientUid: IDS.ownerA.uid,
      title: 'Payment awaiting verification',
      body: 'Priya Nair submitted a UPI reference for this month.',
      type: 'rent',
      read: false,
      createdAt: daysFromNow(-0.2),
    },
  },

  // Pending subscription upgrade request by owner A
  {
    collection: 'subscription_requests',
    id: 'mock-subreq-a1',
    data: {
      id: 'mock-subreq-a1',
      ownerId: IDS.ownerA.uid,
      requestedPlan: PLAN_TIER.PRO,
      billingCycle: 'monthly',
      status: 'pending',
      createdAt: daysFromNow(-1),
    },
  },

  // Resident accounts (each stay links to its account via tenants.residentUid)
  {
    collection: 'residents',
    id: IDS.residentA1.uid,
    data: {
      id: IDS.residentA1.uid,
      name: 'Vikram Singh',
      phone: IDS.residentA1.phone,
      email: IDS.residentA1.email,
      createdAt: daysFromNow(-80),
      updatedAt: now(),
    },
  },
  {
    collection: 'residents',
    id: IDS.residentA2.uid,
    data: {
      id: IDS.residentA2.uid,
      name: 'Priya Nair',
      phone: IDS.residentA2.phone,
      email: IDS.residentA2.email,
      createdAt: daysFromNow(-80),
      updatedAt: now(),
    },
  },

  // Portal token for resident A1 (hash is the doc id; raw stays client-side)
  {
    collection: 'portal_tokens',
    id: hashToken(PORTAL_TOKEN_A1),
    data: {
      tenantId: TENANT_A1,
      ownerId: IDS.ownerA.uid,
      expiresAt: daysFromNow(90),
      createdAt: daysFromNow(-90),
    },
  },

  // ---- OWNER B (isolation target — smaller, separate PG) ----
  ownerDoc(IDS.ownerB.uid, 'Anita Sharma', IDS.ownerB.email, IDS.ownerB.phone, 'Green Nest PG'),
  propertyDoc(IDS.ownerB.uid, 'Green Nest PG'),
  bedDoc(BED_B1, IDS.ownerB.uid, 1, '1', 'A', 900000, BED_STATUS.OCCUPIED, {
    id: TENANT_B1,
    name: 'Rahul Verma',
    phone: IDS.residentB1.phone,
  }),
  tenantDoc(TENANT_B1, IDS.ownerB.uid, 'Anita Sharma', BED_B1, '1', 'A', 'Rahul Verma', IDS.residentB1.phone, 900000, PORTAL_TOKEN_B1, IDS.residentB1.email, IDS.residentB1.uid),
  rentDoc(TENANT_B1, IDS.ownerB.uid, PERIOD, 'Rahul Verma', BED_B1, 'A', '1', 900000, RENT_STATUS.PENDING),
  {
    collection: 'residents',
    id: IDS.residentB1.uid,
    data: {
      id: IDS.residentB1.uid,
      name: 'Rahul Verma',
      phone: IDS.residentB1.phone,
      email: IDS.residentB1.email,
      createdAt: daysFromNow(-80),
      updatedAt: now(),
    },
  },
  {
    collection: 'portal_tokens',
    id: hashToken(PORTAL_TOKEN_B1),
    data: {
      tenantId: TENANT_B1,
      ownerId: IDS.ownerB.uid,
      expiresAt: daysFromNow(90),
      createdAt: daysFromNow(-90),
    },
  },
];

/** Handy references the flow runners use to target specific docs/accounts. */
export const refs = {
  period: PERIOD,
  lastPeriod: LAST_PERIOD,
  tenants: { A1: TENANT_A1, A2: TENANT_A2, A3: TENANT_A3, B1: TENANT_B1 },
  beds: { A1: BED_A1, A2: BED_A2, A3: BED_A3, A4_vacant: BED_A4, B1: BED_B1 },
  rent: {
    A1_current: rentId(TENANT_A1, PERIOD),
    A2_verify: rentId(TENANT_A2, PERIOD),
    A3_overdue: rentId(TENANT_A3, PERIOD),
    B1_current: rentId(TENANT_B1, PERIOD),
  },
  portalTokens: { A1: PORTAL_TOKEN_A1, B1: PORTAL_TOKEN_B1 },
};
