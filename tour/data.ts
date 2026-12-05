/**
 * App-tour dataset — a realistic snapshot of two running PGs "as of today".
 *
 * Everything is derived from the real clock at seed time (rent periods, due
 * dates, move-in dates, overdue ages), and every value is something a real PG
 * would have: Indian names, valid-looking mobile numbers, round rents by sharing
 * type, 12-digit UPI UTRs, real vendor names for expenses, and believable
 * maintenance / notice / chat text. Nothing is random — the same day always
 * produces the same data, so a failed run can be reproduced.
 *
 * Isolation: every id is prefixed `tour-`, emails use the reserved
 * `example.com` domain (never a real inbox), and the seeder only deletes data
 * owned by these ids — it never touches the e2e suite's or your manual seed.
 *
 * Doc shapes mirror what the services write (see lib/server/services/*): money
 * in paise, dates YYYY-MM-DD, `deletedAt: null` where list queries filter on it.
 */

export const TOUR_PASSWORD = 'PgPass@Tour2026';

// ---------------------------------------------------------------------------
// Clock helpers (Asia/Kolkata calendar, like the app)
// ---------------------------------------------------------------------------
const DAY = 86_400_000;
const istParts = (d: Date) => {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => Number(p.find((x) => x.type === t)!.value);
  return { y: get('year'), m: get('month'), d: get('day') };
};
const pad = (n: number) => String(n).padStart(2, '0');
export const todayISO = (now = new Date()) => {
  const { y, m, d } = istParts(now);
  return `${y}-${pad(m)}-${pad(d)}`;
};
export const isoDaysAgo = (days: number, now = new Date()) => todayISO(new Date(now.getTime() - days * DAY));
export const periodOf = (now = new Date()) => {
  const { y, m } = istParts(now);
  return `${y}-${pad(m)}`;
};
export const shiftPeriod = (period: string, delta: number) => {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
export const monthsBetween = (fromPeriod: string, toPeriod: string) => {
  const [a, b] = [fromPeriod, toPeriod].map((p) => p.split('-').map(Number));
  return (b[0] - a[0]) * 12 + (b[1] - a[1]);
};
/** Day of the current IST month (1–31) — decides whether this month's rent is due yet. */
export const dayOfMonth = (now = new Date()) => istParts(now).d;

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------
export const ADMIN = {
  uid: 'tour-admin-neha',
  name: 'Neha Kapoor',
  email: 'neha.kapoor@example.com',
};
export const SUPPORT_ADMIN = {
  uid: 'tour-admin-rohit',
  name: 'Rohit Bansal',
  email: 'rohit.bansal@example.com',
};

export const OWNER = {
  uid: 'tour-owner-ramesh',
  name: 'Ramesh Gowda',
  email: 'ramesh.gowda@example.com',
  phone: '9845012876',
  pgName: 'Sri Sai Comforts Gents PG',
  pgAddress: '#214, 17th Cross, Sector 4, HSR Layout, Bengaluru 560102',
  city: 'Bengaluru',
  area: 'HSR Layout',
  upiId: 'srisaicomforts@okhdfcbank',
};
/** Second property of the same owner (exercises the property switcher). */
export const ANNEXE = {
  id: 'tour-prop-annexe',
  pgName: 'Sri Sai Comforts Annexe',
  pgAddress: '#58, 6th Block, Koramangala, Bengaluru 560095',
  city: 'Bengaluru',
  area: 'Koramangala',
};
export const OWNER2 = {
  uid: 'tour-owner-lakshmi',
  name: 'Lakshmi Narayanan',
  email: 'lakshmi.narayanan@example.com',
  phone: '9849034512',
  pgName: 'Lakshmi Ladies Hostel',
  pgAddress: 'Plot 31, Ayyappa Society, Madhapur, Hyderabad 500081',
  city: 'Hyderabad',
  area: 'Madhapur',
  upiId: 'lakshmihostel@ybl',
};
export const STAFF = {
  uid: 'tour-staff-manjunath',
  name: 'Manjunath K',
  email: 'manjunath.k@example.com',
  phone: '9741056230',
};

/** Resident APP accounts (sign in at /login). */
export const RESIDENTS = {
  /** Lives at Sri Sai (Room 102-A), stay linked to the account. */
  arjun: { uid: 'tour-res-arjun', name: 'Arjun Nair', email: 'arjun.nair@example.com', phone: '9946021735' },
  /** No stay yet — has a PENDING request to join Sri Sai. */
  tejas: { uid: 'tour-res-tejas', name: 'Tejas Kulkarni', email: 'tejas.kulkarni@example.com', phone: '9823047719' },
  /** Request ACCEPTED by Sri Sai — chatting about a room. */
  faizan: { uid: 'tour-res-faizan', name: 'Faizan Ahmed', email: 'faizan.ahmed@example.com', phone: '9886013420' },
  /** Lives at Lakshmi Ladies Hostel (other owner — isolation). */
  sneha: { uid: 'tour-res-sneha', name: 'Sneha Reddy', email: 'sneha.reddy@example.com', phone: '9959082264' },
} as const;

/**
 * Naveen Kumar lives in 201-A but never installed the app. The tour SIGNS HIM UP
 * through the UI, then he links his stay with the pass + PIN his PG sent him.
 */
export const NEW_RESIDENT = {
  name: 'Naveen Kumar',
  email: 'naveen.kumar@example.com',
  phone: '9008134672',
};
/** A brand-new resident the tour signs up and walks through the full join flow. */
export const JOINER = {
  name: 'Rahul Menon',
  email: 'rahul.menon@example.com',
  phone: '9895047128',
};

// ---------------------------------------------------------------------------
// Rooms & beds
// ---------------------------------------------------------------------------
export interface BedSeed {
  id: string;
  ownerId: string;
  propertyId: string;
  floor: number;
  room: string;
  label: string;
  sharing: '1' | '2' | '3';
  ac: boolean;
  rent: number; // ₹ / month
  maintenance?: boolean;
}

/** Bengaluru gents-PG pricing by sharing type (₹/month), AC adds ₹1,500. */
const SRI_SAI_RENT: Record<BedSeed['sharing'], number> = { '1': 14500, '2': 9500, '3': 7500 };
const LAKSHMI_RENT: Record<BedSeed['sharing'], number> = { '1': 13000, '2': 8500, '3': 6800 };

function buildBeds(
  ownerId: string,
  propertyId: string,
  layout: Array<{ floor: number; rooms: Array<{ room: string; sharing: BedSeed['sharing']; ac?: boolean }> }>,
  rates: Record<BedSeed['sharing'], number>
): BedSeed[] {
  const out: BedSeed[] = [];
  for (const f of layout) {
    for (const r of f.rooms) {
      const n = Number(r.sharing);
      for (let i = 0; i < n; i++) {
        const label = `${r.room}-${String.fromCharCode(65 + i)}`;
        out.push({
          id: `tour-bed-${propertyId === ownerId ? 'main' : 'annexe'}-${ownerId.slice(-6)}-${label}`,
          ownerId,
          propertyId,
          floor: f.floor,
          room: r.room,
          label,
          sharing: r.sharing,
          ac: !!r.ac,
          rent: rates[r.sharing] + (r.ac ? 1500 : 0),
        });
      }
    }
  }
  return out;
}

export const SRI_SAI_BEDS = buildBeds(
  OWNER.uid,
  OWNER.uid,
  [
    {
      floor: 1,
      rooms: [
        { room: '101', sharing: '2' },
        { room: '102', sharing: '2', ac: true },
        { room: '103', sharing: '3' },
        { room: '104', sharing: '1' },
      ],
    },
    {
      floor: 2,
      rooms: [
        { room: '201', sharing: '2' },
        { room: '202', sharing: '3' },
        { room: '203', sharing: '2', ac: true },
        { room: '204', sharing: '1', ac: true },
      ],
    },
    {
      floor: 3,
      rooms: [
        { room: '301', sharing: '3' },
        { room: '302', sharing: '2' },
        { room: '303', sharing: '3' },
      ],
    },
  ],
  SRI_SAI_RENT
);
// One bed under repair (geyser line work in 303).
SRI_SAI_BEDS.find((b) => b.label === '303-B')!.maintenance = true;

export const ANNEXE_BEDS = buildBeds(
  OWNER.uid,
  ANNEXE.id,
  [
    {
      floor: 1,
      rooms: [
        { room: 'A1', sharing: '2' },
        { room: 'A2', sharing: '2' },
      ],
    },
    { floor: 2, rooms: [{ room: 'B1', sharing: '3' }] },
  ],
  { '1': 15500, '2': 10500, '3': 8500 }
);

export const LAKSHMI_BEDS = buildBeds(
  OWNER2.uid,
  OWNER2.uid,
  [
    {
      floor: 1,
      rooms: [
        { room: 'G1', sharing: '3' },
        { room: 'G2', sharing: '2' },
      ],
    },
    {
      floor: 2,
      rooms: [
        { room: 'F1', sharing: '2' },
        { room: 'F2', sharing: '3' },
      ],
    },
  ],
  LAKSHMI_RENT
);

// ---------------------------------------------------------------------------
// Residents living in the PGs (tenant records)
// ---------------------------------------------------------------------------
export type RentPlan =
  | 'paid' // this month paid (UPI)
  | 'paid_cash' // this month paid in cash
  | 'verify' // resident submitted a UTR, owner hasn't confirmed
  | 'pending' // not paid yet (due on the due day)
  | 'partial' // part-paid this month
  | 'overdue'; // last month unpaid too

export interface TenantSeed {
  id: string;
  bedLabel: string;
  name: string;
  phone: string;
  email?: string;
  monthsAgo: number; // moved in N months ago
  moveInDay: number; // day of that month
  plan: RentPlan;
  emergency: { name: string; phone: string; relation: string };
  idProofType: 'aadhaar' | 'driving_license' | 'passport' | 'voter_id';
  residentUid?: string;
  /** Raw pass token (only the SHA-256 is stored, like the app). */
  token: string;
}

const tok = (slug: string) => `tourPass_${slug}_7Hq2Lm9Vx4Kp8Wn3Zs6Rb1Df5Jt0`;

export const SRI_SAI_TENANTS: TenantSeed[] = [
  {
    id: 'tour-t-rohit',
    bedLabel: '101-A',
    name: 'Rohit Verma',
    phone: '9811042367',
    email: 'rohit.verma@example.com',
    monthsAgo: 14,
    moveInDay: 3,
    plan: 'paid',
    emergency: { name: 'Sunil Verma', phone: '9811099021', relation: 'Father' },
    idProofType: 'aadhaar',
    token: tok('rohit'),
  },
  {
    id: 'tour-t-siddharth',
    bedLabel: '101-B',
    name: 'Siddharth Rao',
    phone: '9900128745',
    monthsAgo: 9,
    moveInDay: 12,
    plan: 'verify',
    emergency: { name: 'Kavitha Rao', phone: '9900176430', relation: 'Mother' },
    idProofType: 'aadhaar',
    token: tok('siddharth'),
  },
  {
    id: 'tour-t-arjun',
    bedLabel: '102-A',
    name: RESIDENTS.arjun.name,
    phone: RESIDENTS.arjun.phone,
    email: RESIDENTS.arjun.email,
    monthsAgo: 7,
    moveInDay: 1,
    plan: 'pending',
    emergency: { name: 'Gopinath Nair', phone: '9946088154', relation: 'Father' },
    idProofType: 'passport',
    residentUid: RESIDENTS.arjun.uid,
    token: tok('arjun'),
  },
  {
    id: 'tour-t-irfan',
    bedLabel: '102-B',
    name: 'Mohammed Irfan',
    phone: '9886540213',
    monthsAgo: 5,
    moveInDay: 18,
    plan: 'paid',
    emergency: { name: 'Shabana Begum', phone: '9886577120', relation: 'Mother' },
    idProofType: 'aadhaar',
    token: tok('irfan'),
  },
  {
    id: 'tour-t-vikram',
    bedLabel: '103-A',
    name: 'Vikram Singh',
    phone: '9971203458',
    monthsAgo: 11,
    moveInDay: 7,
    plan: 'overdue',
    emergency: { name: 'Harpreet Singh', phone: '9971266780', relation: 'Brother' },
    idProofType: 'driving_license',
    token: tok('vikram'),
  },
  {
    id: 'tour-t-kiran',
    bedLabel: '103-B',
    name: 'Kiran Shetty',
    phone: '9741028836',
    monthsAgo: 3,
    moveInDay: 9,
    plan: 'paid_cash',
    emergency: { name: 'Prema Shetty', phone: '9741011290', relation: 'Mother' },
    idProofType: 'aadhaar',
    token: tok('kiran'),
  },
  {
    id: 'tour-t-abhishek',
    bedLabel: '103-C',
    name: 'Abhishek Mishra',
    phone: '9935017742',
    monthsAgo: 2,
    moveInDay: 22,
    plan: 'partial',
    emergency: { name: 'Rajesh Mishra', phone: '9935044108', relation: 'Father' },
    idProofType: 'aadhaar',
    token: tok('abhishek'),
  },
  {
    id: 'tour-t-varun',
    bedLabel: '104-A',
    name: 'Varun Iyer',
    phone: '9840215576',
    email: 'varun.iyer@example.com',
    monthsAgo: 16,
    moveInDay: 5,
    plan: 'paid',
    emergency: { name: 'Lalitha Iyer', phone: '9840244911', relation: 'Mother' },
    idProofType: 'passport',
    token: tok('varun'),
  },
  {
    id: 'tour-t-naveen',
    bedLabel: '201-A',
    name: 'Naveen Kumar',
    phone: '9008134672',
    monthsAgo: 6,
    moveInDay: 14,
    plan: 'pending',
    emergency: { name: 'Shankar Kumar', phone: '9008190045', relation: 'Father' },
    idProofType: 'voter_id',
    token: tok('naveen'),
  },
  {
    id: 'tour-t-aditya',
    bedLabel: '201-B',
    name: 'Aditya Joshi',
    phone: '9822431908',
    monthsAgo: 8,
    moveInDay: 2,
    plan: 'paid',
    emergency: { name: 'Meera Joshi', phone: '9822470031', relation: 'Mother' },
    idProofType: 'aadhaar',
    token: tok('aditya'),
  },
  {
    id: 'tour-t-harsha',
    bedLabel: '202-A',
    name: 'Harsha Vardhan',
    phone: '9849302217',
    monthsAgo: 4,
    moveInDay: 11,
    plan: 'verify',
    emergency: { name: 'Srinivas Rao', phone: '9849376620', relation: 'Father' },
    idProofType: 'aadhaar',
    token: tok('harsha'),
  },
  {
    id: 'tour-t-manoj',
    bedLabel: '202-B',
    name: 'Manoj Patil',
    phone: '9763015584',
    monthsAgo: 12,
    moveInDay: 6,
    plan: 'paid',
    emergency: { name: 'Sunita Patil', phone: '9763047712', relation: 'Mother' },
    idProofType: 'driving_license',
    token: tok('manoj'),
  },
  {
    id: 'tour-t-deepak',
    bedLabel: '203-A',
    name: 'Deepak Chauhan',
    phone: '9810573326',
    monthsAgo: 10,
    moveInDay: 15,
    plan: 'overdue',
    emergency: { name: 'Ramesh Chauhan', phone: '9810550904', relation: 'Father' },
    idProofType: 'aadhaar',
    token: tok('deepak'),
  },
  {
    id: 'tour-t-nikhil',
    bedLabel: '203-B',
    name: 'Nikhil Bhat',
    phone: '9448027761',
    monthsAgo: 1,
    moveInDay: 20,
    plan: 'pending',
    emergency: { name: 'Ganesh Bhat', phone: '9448066193', relation: 'Father' },
    idProofType: 'aadhaar',
    token: tok('nikhil'),
  },
  {
    id: 'tour-t-saiteja',
    bedLabel: '204-A',
    name: 'Sai Teja',
    phone: '9989114503',
    monthsAgo: 5,
    moveInDay: 1,
    plan: 'paid',
    emergency: { name: 'Padma Latha', phone: '9989172284', relation: 'Mother' },
    idProofType: 'aadhaar',
    token: tok('saiteja'),
  },
  {
    id: 'tour-t-gaurav',
    bedLabel: '301-A',
    name: 'Gaurav Saxena',
    phone: '9839025617',
    monthsAgo: 13,
    moveInDay: 8,
    plan: 'paid',
    emergency: { name: 'Anil Saxena', phone: '9839061142', relation: 'Father' },
    idProofType: 'passport',
    token: tok('gaurav'),
  },
  {
    id: 'tour-t-amit',
    bedLabel: '301-B',
    name: 'Amit Das',
    phone: '9831406728',
    monthsAgo: 2,
    moveInDay: 4,
    plan: 'pending',
    emergency: { name: 'Rina Das', phone: '9831455019', relation: 'Mother' },
    idProofType: 'aadhaar',
    token: tok('amit'),
  },
  {
    id: 'tour-t-suresh',
    bedLabel: '302-A',
    name: 'Suresh Babu',
    phone: '9845367102',
    monthsAgo: 7,
    moveInDay: 10,
    plan: 'paid_cash',
    emergency: { name: 'Lakshmi Devi', phone: '9845388410', relation: 'Mother' },
    idProofType: 'voter_id',
    token: tok('suresh'),
  },
  {
    id: 'tour-t-akash',
    bedLabel: '302-B',
    name: 'Akash Jain',
    phone: '9929140385',
    monthsAgo: 3,
    moveInDay: 16,
    plan: 'paid',
    emergency: { name: 'Manish Jain', phone: '9929178820', relation: 'Father' },
    idProofType: 'aadhaar',
    token: tok('akash'),
  },
  {
    id: 'tour-t-prakash',
    bedLabel: '303-A',
    name: 'Prakash Hegde',
    phone: '9480216635',
    monthsAgo: 9,
    moveInDay: 19,
    plan: 'verify',
    emergency: { name: 'Sharada Hegde', phone: '9480244917', relation: 'Mother' },
    idProofType: 'aadhaar',
    token: tok('prakash'),
  },
];

/** Annexe (2nd property) — a few residents so the switcher shows real numbers. */
export const ANNEXE_TENANTS: TenantSeed[] = [
  {
    id: 'tour-t-rakesh',
    bedLabel: 'A1-A',
    name: 'Rakesh Yadav',
    phone: '9918034527',
    monthsAgo: 4,
    moveInDay: 3,
    plan: 'paid',
    emergency: { name: 'Kamla Yadav', phone: '9918066201', relation: 'Mother' },
    idProofType: 'aadhaar',
    token: tok('rakesh'),
  },
  {
    id: 'tour-t-sandeep',
    bedLabel: 'A1-B',
    name: 'Sandeep Reddy',
    phone: '9866203154',
    monthsAgo: 2,
    moveInDay: 12,
    plan: 'pending',
    emergency: { name: 'Venkat Reddy', phone: '9866240078', relation: 'Father' },
    idProofType: 'aadhaar',
    token: tok('sandeep'),
  },
  {
    id: 'tour-t-ravi',
    bedLabel: 'B1-A',
    name: 'Ravi Teja',
    phone: '9963015842',
    monthsAgo: 6,
    moveInDay: 6,
    plan: 'paid',
    emergency: { name: 'Bhaskar Rao', phone: '9963047710', relation: 'Father' },
    idProofType: 'voter_id',
    token: tok('raviteja'),
  },
];

export const LAKSHMI_TENANTS: TenantSeed[] = [
  {
    id: 'tour-t-sneha',
    bedLabel: 'G1-A',
    name: RESIDENTS.sneha.name,
    phone: RESIDENTS.sneha.phone,
    email: RESIDENTS.sneha.email,
    monthsAgo: 5,
    moveInDay: 2,
    plan: 'paid',
    emergency: { name: 'Venkata Reddy', phone: '9959011847', relation: 'Father' },
    idProofType: 'aadhaar',
    residentUid: RESIDENTS.sneha.uid,
    token: tok('sneha'),
  },
  {
    id: 'tour-t-ananya',
    bedLabel: 'G1-B',
    name: 'Ananya Sharma',
    phone: '9810267734',
    monthsAgo: 8,
    moveInDay: 10,
    plan: 'pending',
    emergency: { name: 'Rakesh Sharma', phone: '9810233019', relation: 'Father' },
    idProofType: 'aadhaar',
    token: tok('ananya'),
  },
  {
    id: 'tour-t-divya',
    bedLabel: 'G2-A',
    name: 'Divya Menon',
    phone: '9447013362',
    monthsAgo: 3,
    moveInDay: 5,
    plan: 'verify',
    emergency: { name: 'Suja Menon', phone: '9447055208', relation: 'Mother' },
    idProofType: 'passport',
    token: tok('divya'),
  },
  {
    id: 'tour-t-pooja',
    bedLabel: 'F1-A',
    name: 'Pooja Iyer',
    phone: '9884126670',
    monthsAgo: 11,
    moveInDay: 1,
    plan: 'paid',
    emergency: { name: 'Ramesh Iyer', phone: '9884177214', relation: 'Father' },
    idProofType: 'aadhaar',
    token: tok('pooja'),
  },
  {
    id: 'tour-t-keerthi',
    bedLabel: 'F2-A',
    name: 'Keerthi Rao',
    phone: '9701442385',
    monthsAgo: 1,
    moveInDay: 15,
    plan: 'pending',
    emergency: { name: 'Sridevi Rao', phone: '9701477130', relation: 'Mother' },
    idProofType: 'aadhaar',
    token: tok('keerthi'),
  },
];

/** The stay the tour's NEW resident links with pass + PIN (no account linked yet). */
export const LINKABLE_STAY = SRI_SAI_TENANTS.find((t) => t.id === 'tour-t-naveen')!;
/** The pass the public "resident pass" (portal) walk-through uses — must stay unlinked & pending. */
export const PORTAL_STAY = SRI_SAI_TENANTS.find((t) => t.id === 'tour-t-amit')!;
/** The bed the owner confirms for the joiner in the join-flow walk-through (vacant). */
export const JOIN_BED_LABEL = '303-C';
/** A vacant bed the owner assigns a walk-in resident to. */
export const WALKIN_BED_LABEL = '202-C';
export const WALKIN = { name: 'Karthik Shenoy', phone: '9902157743' };

export const bedOf = (beds: BedSeed[], label: string) => beds.find((b) => b.label === label)!;

// ---------------------------------------------------------------------------
// Operating data (vendors, tickets, notices, chats) — real-world wording
// ---------------------------------------------------------------------------
export const EXPENSES_MONTHLY = [
  { category: 'utilities', vendor: 'BESCOM', note: 'Electricity bill — main meter', amount: 38640, day: 8 },
  { category: 'utilities', vendor: 'BWSSB', note: 'Water bill', amount: 4210, day: 10 },
  { category: 'internet', vendor: 'Airtel Xstream Fiber', note: '300 Mbps plan', amount: 2359, day: 3 },
  { category: 'salary', vendor: 'Raju (cook)', note: 'Monthly salary', amount: 18000, day: 1 },
  { category: 'salary', vendor: 'Lakshmamma (housekeeping)', note: 'Monthly salary', amount: 12000, day: 1 },
  { category: 'food', vendor: 'Reliance Smart, HSR Layout', note: 'Groceries & vegetables', amount: 21450, day: 6 },
  { category: 'supplies', vendor: 'Indane Gas', note: '4 commercial cylinders', amount: 7320, day: 12 },
] as const;
export const EXPENSES_ONE_OFF = [
  {
    category: 'maintenance',
    vendor: 'Sri Ganesh Plumbing Works',
    note: 'Bathroom tap & flush repair, room 204',
    amount: 850,
    daysAgo: 4,
  },
  { category: 'maintenance', vendor: 'Urban Company', note: 'Pest control — all floors', amount: 3499, daysAgo: 18 },
  { category: 'supplies', vendor: 'Amazon', note: 'LED tube lights (10 pcs)', amount: 1890, daysAgo: 9 },
] as const;

export const TICKETS = [
  {
    tenantId: 'tour-t-irfan',
    category: 'electrical',
    description: 'Geyser in the 102 bathroom is not heating since morning. Trip switch looks fine.',
    status: 'open',
    hoursAgo: 5,
  },
  {
    tenantId: 'tour-t-gaurav',
    category: 'wifi',
    description: 'Wi-Fi keeps disconnecting on the 3rd floor every evening after 9 PM.',
    status: 'in_progress',
    hoursAgo: 30,
  },
  {
    tenantId: 'tour-t-manoj',
    category: 'plumbing',
    description: 'Tap in the 202 bathroom is leaking continuously, water is collecting on the floor.',
    status: 'resolved',
    hoursAgo: 96,
  },
  {
    tenantId: 'tour-t-naveen',
    category: 'furniture',
    description: 'Wardrobe door hinge in 201 is broken and the door does not close.',
    status: 'open',
    hoursAgo: 20,
  },
  {
    tenantId: 'tour-t-akash',
    category: 'cleaning',
    description: 'Common washroom on the 3rd floor was not cleaned today.',
    status: 'resolved',
    hoursAgo: 52,
  },
] as const;

export const NOTICES = [
  {
    title: 'Water supply off on Sunday, 7 AM – 11 AM',
    body: 'BWSSB is doing pipeline maintenance in Sector 4. Please store water on Saturday night. Drinking water from the RO will be available.',
    audience: 'all',
    pinned: true,
    daysAgo: 1,
  },
  {
    title: 'Rent due by the 5th',
    body: 'Monthly rent is due on or before the 5th. A late fee of ₹50 per day applies after the 8th. Pay by UPI to srisaicomforts@okhdfcbank and enter the UTR in the app.',
    audience: 'residents',
    pinned: false,
    daysAgo: 6,
  },
  {
    title: 'Pest control this Saturday',
    body: 'Urban Company will do pest control on all floors on Saturday from 10 AM. Please keep food packed and rooms unlocked between 10 AM and 1 PM.',
    audience: 'all',
    pinned: false,
    daysAgo: 12,
  },
  {
    title: 'Night entry after 11 PM',
    body: 'Please inform the warden on WhatsApp if you will return after 11 PM. The main gate is locked at 11:30 PM.',
    audience: 'residents',
    pinned: false,
    daysAgo: 20,
  },
] as const;

export const VISITORS = [
  {
    name: 'Gopinath Nair',
    purpose: 'Visiting son',
    visitingResident: 'Arjun Nair',
    room: '102',
    phone: '9946088154',
    minutesAgo: 40,
    out: false,
  },
  {
    name: 'Swiggy delivery',
    purpose: 'Food delivery',
    visitingResident: 'Varun Iyer',
    room: '104',
    phone: '',
    minutesAgo: 95,
    out: true,
  },
  {
    name: 'Ravi (Airtel technician)',
    purpose: 'Wi-Fi router check, 3rd floor',
    visitingResident: '',
    room: '',
    phone: '9880034512',
    minutesAgo: 180,
    out: true,
  },
] as const;

export const TASKS = [
  {
    title: 'Clean overhead water tank',
    note: 'Monthly cleaning — coordinate with Lakshmamma.',
    dueInDays: 3,
    assigned: true,
    done: false,
  },
  {
    title: 'Replace corridor tube light, 2nd floor',
    note: 'Spare LED tubes are in the store room.',
    dueInDays: 0,
    assigned: true,
    done: false,
  },
  {
    title: 'Collect pending rent from 103-A and 203-A',
    note: 'Both are overdue from last month.',
    dueInDays: 1,
    assigned: true,
    done: false,
  },
  { title: 'Check fire extinguisher expiry', note: 'Ground floor + each landing.', dueInDays: -2, assigned: false, done: true },
] as const;

export const ASSETS = [
  {
    location: 'common',
    room: null,
    name: 'Kent RO water purifier',
    category: 'appliance',
    quantity: 2,
    condition: 'good',
    purchase: 420,
    warrantyDays: 310,
  },
  {
    location: 'common',
    room: null,
    name: 'LG 7 kg washing machine',
    category: 'appliance',
    quantity: 1,
    condition: 'fair',
    purchase: 900,
    warrantyDays: -175,
  },
  {
    location: 'common',
    room: null,
    name: 'Godrej double-door fridge',
    category: 'appliance',
    quantity: 1,
    condition: 'good',
    purchase: 260,
    warrantyDays: 20,
  },
  {
    location: 'room',
    room: '102',
    name: 'Voltas 1.5 ton split AC',
    category: 'electrical',
    quantity: 1,
    condition: 'good',
    purchase: 380,
    warrantyDays: 350,
  },
  {
    location: 'room',
    room: '201',
    name: 'Steel wardrobe',
    category: 'furniture',
    quantity: 2,
    condition: 'damaged',
    purchase: 1100,
    warrantyDays: null,
  },
  {
    location: 'room',
    room: '103',
    name: 'Mattress (single, 5 inch)',
    category: 'bedding',
    quantity: 3,
    condition: 'good',
    purchase: 200,
    warrantyDays: null,
  },
] as const;

export const REVIEWS = [
  {
    reviewerUid: RESIDENTS.arjun.uid,
    name: RESIDENTS.arjun.name,
    rating: 4,
    text: 'Clean rooms and the food is homely — the Sunday biryani is the best. Wi-Fi on the 3rd floor could be better.',
    daysAgo: 15,
  },
] as const;

/** Faizan ⇄ owner chat on the accepted request (oldest first). */
export const FAIZAN_CHAT = [
  {
    from: 'resident',
    text: 'Hi sir, I am joining a company in HSR from next month. Is a sharing room available?',
    minutesAgo: 1500,
  },
  {
    from: 'owner',
    text: 'Hi Faizan, yes. Bed 301-C (3-sharing) is free from the 1st. ₹7,500 a month with breakfast and dinner, one month deposit.',
    minutesAgo: 1440,
  },
  { from: 'resident', text: 'Can I come and see the room on Saturday around 11 AM?', minutesAgo: 1380 },
  { from: 'owner', text: 'Sure, ask for Manjunath at the gate. He will show you the room.', minutesAgo: 1375 },
] as const;

export const SUPPORT_CHAT = [
  { sender: 'owner', text: 'Hello, can I add my Koramangala annexe as a second PG under the same account?', minutesAgo: 4320 },
  {
    sender: 'admin',
    text: 'Yes — go to Settings → Properties → Add property. Your beds and receipts stay separate per property.',
    minutesAgo: 4290,
  },
  {
    sender: 'owner',
    text: 'Done, thank you! One more thing — can residents pay the deposit in two instalments?',
    minutesAgo: 60,
  },
] as const;
