/**
 * Shapes of the demo dataset (seed/data/*). Pure data — the runner
 * (seed/run.ts) turns it into app state ONLY through the production services.
 * Dates are relative to the day the seed runs (IST), so the data always looks
 * current: "monthsAgo", "daysAgo", "inDays".
 */

export type PgKey =
  | 'ramesh.main'
  | 'ramesh.annexe'
  | 'ramesh.tech'
  | 'lakshmi.main'
  | 'lakshmi.gachi'
  | 'faizan.main'
  | 'anitha.main'
  | 'vikram.main'
  | 'sourav.main'
  | 'deepak.main'
  | 'kavya.main'
  | 'kavya.btm';

export type OwnerKey = 'ramesh' | 'lakshmi' | 'faizan' | 'anitha' | 'vikram' | 'sourav' | 'deepak' | 'kavya';

export interface RoomSpec {
  room: string;
  floor: number;
  sharing: '1' | '2' | '3' | '4';
  ac: boolean;
  /** Monthly rent per bed, rupees. */
  rent: number;
  /** Bed labels in the room; default A, B, C… by sharing. */
  labels?: string[];
}

export interface PgSpec {
  key: PgKey;
  owner: OwnerKey;
  primary: boolean;
  pgName: string;
  address: string;
  city: string;
  area: string;
  category: 'gents' | 'ladies' | 'coliving';
  rooms: RoomSpec[];
  /** Bed held under maintenance (no resident). */
  maintenanceBeds?: string[];
  houseRules?: {
    timings: { gateClose?: string; visitorsFrom?: string; visitorsTo?: string; quietFrom?: string; quietTo?: string };
    unticked?: string[];
    ticked?: string[];
    custom?: string[];
    /** Save again with this extra rule → version 2 (residents must re-accept). */
    revisedCustom?: string;
  };
  messMenu?: { days: Record<string, Record<string, string>>; note?: string };
}

export type PlanScenario =
  | { tier: 'free' }
  | { tier: 'growth' | 'pro'; cycle: 'monthly' | 'yearly'; state: 'active' }
  /** Paid plan ending in N days (reminders due). */
  | { tier: 'growth' | 'pro'; cycle: 'monthly' | 'yearly'; state: 'ending'; endsInDays: number }
  /** Paid plan that ended N days ago — inside the 7-day grace. */
  | { tier: 'growth' | 'pro'; cycle: 'monthly' | 'yearly'; state: 'grace'; endedDaysAgo: number }
  /** Paid plan that ended long enough ago to be moved to Free. */
  | { tier: 'growth' | 'pro'; cycle: 'monthly' | 'yearly'; state: 'downgraded'; endedDaysAgo: number };

export interface OwnerSpec {
  key: OwnerKey;
  uid: string;
  name: string;
  email: string;
  phone: string;
  upiId: string;
  profile: {
    foodPlan: '3_meals' | '2_meals' | 'no_food';
    foodCuisine?: 'both' | 'south' | 'north';
    noticePeriodDays: number;
    rentDueDay: number;
    lateFeePerDayPaise: number;
    lateFeeGraceDays: number;
    amenities: string[];
    listed: boolean;
  };
  plan: PlanScenario;
  /** A later upgrade the admin has NOT decided yet / rejected. */
  upgradeRequest?: { tier: 'growth' | 'pro'; cycle: 'monthly' | 'yearly'; outcome: 'pending' | 'rejected'; rejectReason?: string };
  /** Admin switches PG features off for this owner. */
  featuresOff?: Array<'discovery' | 'staff' | 'reviews' | 'guests'>;
  suspended?: { reason: string };
  closure?: { reason: string; withdrawn?: boolean };
  expenses: Array<{ pg: PgKey; category: string; vendor: string; amount: number; day: number; monthsAgo: number; note: string; removed?: boolean }>;
  assets: Array<{ pg: PgKey; location: 'room' | 'common'; room?: string; name: string; category: 'furniture' | 'appliance' | 'electrical' | 'bedding' | 'other'; quantity: number; condition: 'good' | 'fair' | 'damaged' | 'missing'; purchasedDaysAgo?: number; warrantyDays?: number }>;
  notices: Array<{ pg: PgKey; title: string; body: string; audience: 'all' | 'residents' | 'staff'; room?: string; pinned?: boolean; expiresInDays?: number; removed?: boolean }>;
  utilities: Array<{ pg: PgKey; type: 'electricity' | 'water' | 'gas' | 'internet' | 'other'; provider: string; monthsAgo: number; scope: 'room' | 'property'; room?: string; totalRupees: number; rule: 'equal' | 'occupancy_days'; meter?: { previous: number; current: number }; then: 'apply' | 'keep_pending' | 'apply_then_void'; voidReason?: string }>;
  supportChat?: Array<{ from: 'owner' | 'admin'; text: string }>;
}

export type PayPlan =
  | 'paid_upi' // confirmed with a 12-digit UTR
  | 'paid_cash'
  | 'verify' // resident reported a UPI payment, owner hasn't confirmed
  | 'partial' // part paid
  | 'pending' // not paid yet (this month)
  | 'overdue'; // last month unpaid too

export interface StaySpec {
  pg: PgKey;
  bed: string; // bed label, e.g. "101-A"
  name: string;
  phone: string;
  email?: string;
  idProofType: 'aadhaar' | 'pan' | 'passport' | 'driving_license' | 'voter_id';
  emergency?: { name: string; phone: string; relation: string };
  monthsAgo: number; // moved in N months ago (0 = this month)
  moveInDay: number;
  /** Agreed rent if different from the bed price (rupees). */
  rent?: number;
  depositRupees: number;
  depositPaidRupees?: number; // default = full
  /** Payment pattern for the current month (earlier months are paid). */
  pay: PayPlan;
  /** How the resident app account got the stay. */
  account?: { resident: string; via: 'pass_link' | 'join_request' };
  movedOut?: { daysAgo: number; deductionRupees?: number; deductionReason?: string; refundIssued?: boolean } | { atMonthEnd: true };
  removed?: boolean; // owner removed the resident (7-day undo window)
  transferTo?: { bed: string; reason: string };
  revision?: { rupees: number; fromNextMonth: boolean; reason: string };
  advanceMonths?: number;
  remindedDaysAgo?: number;
  rulesAccepted?: 'current' | 'old' | 'none';
}
