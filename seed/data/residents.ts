import type { PayPlan, PgKey, StaySpec } from './types';
import { email, firebaseUid, mobile } from './contact';

/**
 * RESIDENTS — app accounts, stays, join requests, tickets, reviews.
 *
 * Rule the data (and the app) keeps: an account has at most ONE current stay
 * (no move-out date); past stays in other PGs are fine (Nikhil, Harini).
 *
 * App-account cases:
 *  arjun     linked his pass, always pays by UPI, accepted the current rules, reviews + rates staff
 *  rohit     joined through a join request, reported a UPI payment (owner must verify)
 *  siddharth part-paid this month; rent goes up from next month (scheduled revision)
 *  karthik   2 months overdue, reminded; accepted an OLD rules version (must re-accept)
 *  nikhil    past stay in Noida (moved out, refund paid) + current stay in HSR, moved to another bed
 *  irfan     paid 3 months in advance
 *  sneha     joined via request when rules were v1; rules are now v2
 *  priya     lives in Madhapur and is looking at another PG (pending request) — allowed
 *  ananya    secondary PG (Gachibowli), pays cash
 *  tejas     no stay yet — request pending
 *  meghna    no stay yet — request accepted, chatting with the owner
 *  fatima    one request declined, one she cancelled
 *  rahul     deleted his app account (soft; his stay + pass keep working)
 *  pawan     stays at a PG whose owner is suspended
 *  vivek     at a full Free-plan PG; his abusive review was hidden by an admin
 *  aman      at a PG that was downgraded to Free; has a utility share on his bill
 *  harini    moving out of BTM at month end, already confirmed for HSR from the 1st (one-current-stay rule)
 *  priya2    ANOTHER "Priya Sharma" with the SAME password as priya, at a different PG (isolation)
 *  ananth    just signed up in the app — no stay, no requests (first-time state)
 *
 * Pass-only edge case: two "Amit Kumar" brothers sharing ONE phone (same PIN) in
 * the Koramangala annexe — each pass link opens only its own stay.
 */
export interface ResidentAccount {
  key: string;
  uid: string;
  name: string;
  phone: string;
  email: string;
  deleteAccount?: boolean;
  /** Give this account the SAME password as another one (isolation test). */
  samePasswordAs?: string;
}

const acct = (key: string, name: string, phone: string, local: string, extra: Partial<ResidentAccount> = {}): ResidentAccount => ({
  key,
  uid: firebaseUid(`resident:${key}`),
  name,
  phone,
  email: email(local),
  ...extra,
});

export const RESIDENTS: ResidentAccount[] = [
  acct('arjun', 'Arjun Reddy', '9845567312', 'arjunreddy.blr'),
  acct('rohit', 'Rohit Malviya', '9916604421', 'rohitmalviya1997'),
  acct('siddharth', 'Siddharth Joshi', '8105529934', 'siddharth.joshi92'),
  acct('karthik', 'Karthik Nair', '9562201147', 'karthik_nair'),
  acct('nikhil', 'Nikhil Kamath', '9880045261', 'nikhilkamath.dev'),
  acct('irfan', 'Mohammed Rizwan', '9739906618', 'rizwan.mohammed'),
  acct('sneha', 'Sneha Varma', '9603318840', 'snehavarma.hyd'),
  acct('priya', 'Priya Sharma', '9177046612', 'priyasharma.0598'),
  acct('ananya', 'Ananya Iyer', '9840031129', 'ananya.iyer21'),
  acct('tejas', 'Tejas Deshmukh', '9822501736', 'tejasdeshmukh'),
  acct('meghna', 'Meghna Das', '9831126604', 'meghna.das.kol'),
  acct('fatima', 'Fatima Shaikh', '9867314420', 'fatimashaikh_'),
  acct('rahul', 'Rahul Pillai', '9846620318', 'rahulpillai.kochi', { deleteAccount: true }),
  acct('pawan', 'Pawan Agarwal', '9818842207', 'pawan.agarwal93'),
  acct('vivek', 'Vivek Joshi', '9850077145', 'vivekjoshi.pune'),
  acct('aman', 'Aman Gupta', '9711234580', 'amangupta1802'),
  acct('harini', 'Harini Prakash', '9945012876', 'harini.prakash'),
  // Signed up in the app a minute ago — no stay, no requests yet (first-time empty state).
  acct('ananth', 'Ananth Subramanyam', '9789012345', 'ananth.subramanyam'),
  // Same name AND same password as `priya`, different person / PG — must never see each other's data.
  acct('priya2', 'Priya Sharma', '9008127745', 'priya.sharma.blr', { samePasswordAs: 'priya' }),
];

const em = (relation: string, name: string, phone: string) => ({ name, phone, relation });

/** Named stays (pass-only unless `account` is set). Earlier months are paid; `pay` is this month. */
export const STAYS: StaySpec[] = [
  // ---------------- Sri Sai Comforts, HSR (ramesh.main)
  { pg: 'ramesh.main', bed: '101-A', name: 'Arjun Reddy', phone: '9845567312', email: email('arjunreddy.blr'), idProofType: 'aadhaar', emergency: em('Father', 'Suresh Reddy', '9845533210'), monthsAgo: 8, moveInDay: 3, depositRupees: 19000, pay: 'paid_upi', account: { resident: 'arjun', via: 'pass_link' }, rulesAccepted: 'current' },
  { pg: 'ramesh.main', bed: '101-B', name: 'Rohit Malviya', phone: '9916604421', idProofType: 'pan', emergency: em('Brother', 'Mohit Malviya', '9916604499'), monthsAgo: 3, moveInDay: 12, depositRupees: 19000, pay: 'verify', account: { resident: 'rohit', via: 'join_request' } },
  { pg: 'ramesh.main', bed: '102-A', name: 'Siddharth Joshi', phone: '8105529934', idProofType: 'aadhaar', emergency: em('Mother', 'Latha Joshi', '8105529900'), monthsAgo: 5, moveInDay: 1, depositRupees: 19000, pay: 'partial', account: { resident: 'siddharth', via: 'pass_link' }, revision: { rupees: 10000, fromNextMonth: true, reason: 'Annual revision (+₹500)' }, rulesAccepted: 'current' },
  { pg: 'ramesh.main', bed: '102-B', name: 'Karthik Nair', phone: '9562201147', idProofType: 'driving_license', emergency: em('Father', 'Gopinath Nair', '9562201100'), monthsAgo: 4, moveInDay: 6, depositRupees: 19000, depositPaidRupees: 10000, pay: 'overdue', account: { resident: 'karthik', via: 'pass_link' }, remindedDaysAgo: 2, rulesAccepted: 'old' },
  { pg: 'ramesh.main', bed: '201-A', name: 'Nikhil Kamath', phone: '9880045261', idProofType: 'aadhaar', emergency: em('Father', 'Ganesh Kamath', '9880045200'), monthsAgo: 1, moveInDay: 18, depositRupees: 23000, pay: 'paid_upi', account: { resident: 'nikhil', via: 'pass_link' }, transferTo: { bed: '203-A', reason: 'Wanted a single room' } },
  { pg: 'ramesh.main', bed: '103-A', name: 'Venkatesh Murthy', phone: '9741556683', idProofType: 'voter_id', monthsAgo: 6, moveInDay: 9, depositRupees: 15600, pay: 'paid_cash' },
  { pg: 'ramesh.main', bed: '103-B', name: 'Abhishek Patil', phone: '9535104472', idProofType: 'aadhaar', monthsAgo: 2, moveInDay: 20, depositRupees: 15600, pay: 'pending' },
  { pg: 'ramesh.main', bed: '201-B', name: 'Rahul Krishnan', phone: '9443027719', idProofType: 'passport', monthsAgo: 7, moveInDay: 2, depositRupees: 23000, pay: 'paid_upi' },
  { pg: 'ramesh.main', bed: '202-A', name: 'Sandeep Hegde', phone: '9008812246', idProofType: 'aadhaar', monthsAgo: 10, moveInDay: 4, depositRupees: 23000, pay: 'paid_upi', movedOut: { daysAgo: 20, deductionRupees: 1500, deductionReason: 'Broken study chair + deep cleaning' } },
  { pg: 'ramesh.main', bed: '202-B', name: 'Gaurav Singh', phone: '7019934450', idProofType: 'aadhaar', monthsAgo: 0, moveInDay: 1, depositRupees: 23000, pay: 'pending', removed: true },
  // Harini: confirmed from the 1st of next month (after her BTM move-out is recorded).
  { pg: 'ramesh.main', bed: '202-A', name: 'Harini Prakash', phone: '9945012876', idProofType: 'aadhaar', emergency: em('Mother', 'Vasanthi Prakash', '9945012800'), monthsAgo: -1, moveInDay: 1, depositRupees: 23000, pay: 'pending', account: { resident: 'harini', via: 'join_request' } },

  // ---------------- Annexe, Koramangala (ramesh.annexe)
  { pg: 'ramesh.annexe', bed: 'A1-A', name: 'Mohammed Rizwan', phone: '9739906618', idProofType: 'aadhaar', monthsAgo: 4, moveInDay: 5, depositRupees: 21000, pay: 'paid_upi', account: { resident: 'irfan', via: 'pass_link' }, advanceMonths: 3 },
  { pg: 'ramesh.annexe', bed: 'A1-B', name: 'Deepak Yadav', phone: '9611207738', idProofType: 'aadhaar', monthsAgo: 6, moveInDay: 2, depositRupees: 21000, pay: 'paid_upi' },
  { pg: 'ramesh.annexe', bed: 'A2-A', name: 'Mohit Agarwal', phone: '9599014426', idProofType: 'pan', monthsAgo: 2, moveInDay: 11, depositRupees: 21000, pay: 'verify' },
  { pg: 'ramesh.annexe', bed: 'A3-A', name: 'Akash Menon', phone: '9746602231', idProofType: 'aadhaar', monthsAgo: 5, moveInDay: 7, depositRupees: 25000, pay: 'paid_cash' },
  { pg: 'ramesh.annexe', bed: 'A3-B', name: 'Varun Shetty', phone: '9008856621', idProofType: 'driving_license', monthsAgo: 0, moveInDay: 2, depositRupees: 25000, depositPaidRupees: 12500, pay: 'pending' },

  // Same name + same phone (same last-4 PIN) — separate stays, separate passes.
  { pg: 'ramesh.annexe', bed: 'A2-B', name: 'Amit Kumar', phone: '9886021347', idProofType: 'aadhaar', emergency: em('Father', 'Rajesh Kumar', '9886021300'), monthsAgo: 2, moveInDay: 6, depositRupees: 21000, pay: 'paid_upi' },
  { pg: 'ramesh.annexe', bed: 'A4-A', name: 'Amit Kumar', phone: '9886021347', idProofType: 'pan', emergency: em('Father', 'Rajesh Kumar', '9886021300'), monthsAgo: 1, moveInDay: 9, depositRupees: 25000, pay: 'pending' },

  // ---------------- Padmavathi Ladies Hostel, Madhapur (lakshmi.main)
  { pg: 'lakshmi.main', bed: 'G1-A', name: 'Sneha Varma', phone: '9603318840', idProofType: 'aadhaar', emergency: em('Mother', 'Padma Reddy', '9440123986'), monthsAgo: 5, moveInDay: 4, depositRupees: 15000, pay: 'paid_upi', account: { resident: 'sneha', via: 'join_request' } },
  { pg: 'lakshmi.main', bed: 'G1-B', name: 'Priya Sharma', phone: '9177046612', idProofType: 'aadhaar', monthsAgo: 3, moveInDay: 1, depositRupees: 15000, pay: 'paid_upi', account: { resident: 'priya', via: 'pass_link' }, rulesAccepted: 'current' },
  { pg: 'lakshmi.main', bed: 'G1-C', name: 'Divya Ramachandran', phone: '9493306627', idProofType: 'aadhaar', monthsAgo: 7, moveInDay: 2, depositRupees: 15000, pay: 'paid_upi' },
  { pg: 'lakshmi.main', bed: 'G2-A', name: 'Keerthi Shastry', phone: '9705512248', idProofType: 'pan', monthsAgo: 2, moveInDay: 10, depositRupees: 15000, pay: 'verify' },
  { pg: 'lakshmi.main', bed: 'G2-B', name: 'Bhavana Reddy', phone: '9866023517', idProofType: 'aadhaar', monthsAgo: 4, moveInDay: 3, depositRupees: 15000, pay: 'overdue', remindedDaysAgo: 1 },
  { pg: 'lakshmi.main', bed: 'F1-A', name: 'Shruti Kulkarni', phone: '9850312296', idProofType: 'passport', monthsAgo: 6, moveInDay: 1, depositRupees: 20000, pay: 'paid_cash' },
  { pg: 'lakshmi.main', bed: 'F1-B', name: 'Aishwarya Pillai', phone: '9447720156', idProofType: 'aadhaar', monthsAgo: 0, moveInDay: 3, depositRupees: 20000, pay: 'pending' },
  { pg: 'lakshmi.main', bed: 'F2-A', name: 'Nandini Sharma', phone: '9989014430', idProofType: 'aadhaar', monthsAgo: 9, moveInDay: 6, depositRupees: 20000, pay: 'paid_upi', movedOut: { daysAgo: 40, refundIssued: true } },

  // ---------------- Padmavathi Working Women's Hostel, Gachibowli (lakshmi.gachi)
  { pg: 'lakshmi.gachi', bed: '11-A', name: 'Ananya Iyer', phone: '9840031129', idProofType: 'aadhaar', monthsAgo: 2, moveInDay: 8, depositRupees: 22000, pay: 'paid_cash', account: { resident: 'ananya', via: 'pass_link' } },
  { pg: 'lakshmi.gachi', bed: '11-B', name: 'Sowmya Iyer', phone: '9884405512', idProofType: 'aadhaar', monthsAgo: 4, moveInDay: 1, depositRupees: 22000, pay: 'paid_upi' },
  { pg: 'lakshmi.gachi', bed: '12-A', name: 'Pallavi Joshi', phone: '9765520184', idProofType: 'pan', monthsAgo: 1, moveInDay: 15, depositRupees: 22000, pay: 'partial' },

  // ---------------- Qureshi Boys Hostel, Pune (faizan.main) — the rest are generated (full PG)
  { pg: 'faizan.main', bed: '201-A', name: 'Vivek Joshi', phone: '9850077145', idProofType: 'aadhaar', monthsAgo: 6, moveInDay: 7, depositRupees: 8000, pay: 'paid_upi', account: { resident: 'vivek', via: 'pass_link' } },

  // ---------------- Anitha's Homestay, Chennai (anitha.main)
  { pg: 'anitha.main', bed: '1-A', name: 'Rahul Pillai', phone: '9846620318', idProofType: 'aadhaar', monthsAgo: 3, moveInDay: 5, depositRupees: 18000, pay: 'paid_upi', account: { resident: 'rahul', via: 'pass_link' } },
  { pg: 'anitha.main', bed: '1-B', name: 'Lokesh Kumar', phone: '9944102275', idProofType: 'aadhaar', monthsAgo: 5, moveInDay: 2, depositRupees: 18000, pay: 'paid_upi' },
  { pg: 'anitha.main', bed: '2-A', name: 'Meera Subramanian', phone: '9791034416', idProofType: 'passport', monthsAgo: 2, moveInDay: 9, depositRupees: 18000, pay: 'pending' },
  { pg: 'anitha.main', bed: '2-B', name: 'Arun Prakash', phone: '9003317725', idProofType: 'aadhaar', monthsAgo: 4, moveInDay: 4, depositRupees: 18000, pay: 'overdue' },
  { pg: 'anitha.main', bed: '3-A', name: 'Gowtham R', phone: '9677204418', idProofType: 'voter_id', monthsAgo: 1, moveInDay: 6, depositRupees: 14000, pay: 'paid_cash' },
  { pg: 'anitha.main', bed: '4-A', name: 'Janani Venkatesh', phone: '9840556621', idProofType: 'aadhaar', monthsAgo: 6, moveInDay: 1, depositRupees: 26000, pay: 'paid_upi' },

  // ---------------- Malhotra Boys PG, Noida (vikram.main) — the rest are generated
  { pg: 'vikram.main', bed: '202-A', name: 'Nikhil Kamath', phone: '9880045261', idProofType: 'aadhaar', monthsAgo: 9, moveInDay: 3, depositRupees: 19000, pay: 'paid_upi', movedOut: { daysAgo: 45, deductionRupees: 2000, deductionReason: 'Cupboard lock and key replaced', refundIssued: true }, account: { resident: 'nikhil', via: 'pass_link' } },
  { pg: 'vikram.main', bed: '201-A', name: 'Aman Gupta', phone: '9711234580', idProofType: 'aadhaar', monthsAgo: 3, moveInDay: 10, depositRupees: 19000, pay: 'paid_upi', account: { resident: 'aman', via: 'pass_link' } },

  // ---------------- Royal Stay PG, Delhi (deepak.main — owner suspended)
  { pg: 'deepak.main', bed: '101-A', name: 'Pawan Agarwal', phone: '9818842207', idProofType: 'aadhaar', monthsAgo: 2, moveInDay: 5, depositRupees: 7500, pay: 'pending', account: { resident: 'pawan', via: 'pass_link' } },
  { pg: 'deepak.main', bed: '101-B', name: 'Sunny Chauhan', phone: '9871209934', idProofType: 'aadhaar', monthsAgo: 3, moveInDay: 2, depositRupees: 7500, pay: 'overdue' },
  { pg: 'deepak.main', bed: '201-A', name: 'Ravi Tiwari', phone: '9958823317', idProofType: 'voter_id', monthsAgo: 1, moveInDay: 12, depositRupees: 7500, pay: 'paid_cash' },

  // ---------------- Hegde Girls PG, Jayanagar (kavya.main — hidden from discovery)
  { pg: 'kavya.main', bed: '101-A', name: 'Swathi Bhat', phone: '9480112256', idProofType: 'aadhaar', monthsAgo: 5, moveInDay: 3, depositRupees: 18000, pay: 'paid_upi' },
  { pg: 'kavya.main', bed: '101-B', name: 'Rashmi Gowda', phone: '9902245518', idProofType: 'aadhaar', monthsAgo: 2, moveInDay: 6, depositRupees: 18000, pay: 'pending' },
  { pg: 'kavya.main', bed: '102-A', name: 'Tanvi Deshpande', phone: '9611520087', idProofType: 'pan', monthsAgo: 7, moveInDay: 1, depositRupees: 18000, pay: 'paid_cash' },
  { pg: 'kavya.main', bed: '102-B', name: 'Priya Sharma', phone: '9008127745', idProofType: 'aadhaar', monthsAgo: 3, moveInDay: 5, depositRupees: 18000, pay: 'paid_upi', account: { resident: 'priya2', via: 'pass_link' } },
  { pg: 'kavya.main', bed: '201-A', name: 'Lavanya Krishnamurthy', phone: '9844017764', idProofType: 'aadhaar', monthsAgo: 1, moveInDay: 9, depositRupees: 15000, pay: 'verify' },
  { pg: 'kavya.main', bed: '201-B', name: 'Pooja Hegde', phone: '9008634412', idProofType: 'aadhaar', monthsAgo: 4, moveInDay: 2, depositRupees: 15000, pay: 'paid_upi' },

  // ---------------- Hegde Co-Living, BTM (kavya.btm)
  { pg: 'kavya.btm', bed: '101-A', name: 'Harini Prakash', phone: '9945012876', idProofType: 'aadhaar', monthsAgo: 6, moveInDay: 4, depositRupees: 22000, pay: 'paid_upi', account: { resident: 'harini', via: 'pass_link' }, movedOut: { atMonthEnd: true } },
  { pg: 'kavya.btm', bed: '101-B', name: 'Ishaan Kapoor', phone: '9873301129', idProofType: 'passport', monthsAgo: 3, moveInDay: 7, depositRupees: 22000, pay: 'paid_upi' },
  { pg: 'kavya.btm', bed: '201-A', name: 'Neeraj Pandey', phone: '9415602278', idProofType: 'aadhaar', monthsAgo: 2, moveInDay: 3, depositRupees: 22000, pay: 'partial' },
];

// ---------------------------------------------------------------- generated stays

const FIRST = ['Aditya', 'Akhil', 'Amit', 'Ankit', 'Anurag', 'Ashwin', 'Bharath', 'Chetan', 'Darshan', 'Dhruv', 'Gautham', 'Harsha', 'Hemant', 'Jayant', 'Kiran', 'Kunal', 'Lohith', 'Manish', 'Naveen', 'Pavan', 'Pradeep', 'Rakesh', 'Sachin', 'Santosh', 'Shreyas', 'Sudeep', 'Tarun', 'Uday', 'Vignesh', 'Yogesh', 'Ananya', 'Bhavya', 'Deepika', 'Kavitha', 'Meghana', 'Nisha', 'Prerna', 'Ritu', 'Sahana', 'Tanya'];
const LAST = ['Acharya', 'Bansal', 'Chandra', 'Dutta', 'Gupta', 'Hegde', 'Iyengar', 'Jain', 'Kamath', 'Kulkarni', 'Mishra', 'Naidu', 'Pai', 'Patel', 'Prabhu', 'Raju', 'Saxena', 'Shenoy', 'Srinivas', 'Thakur', 'Varma', 'Yadav'];
const PROOFS: StaySpec['idProofType'][] = ['aadhaar', 'aadhaar', 'aadhaar', 'pan', 'driving_license', 'passport'];

function payFor(i: number): PayPlan {
  const r = i % 20;
  if (r < 13) return 'paid_upi';
  if (r < 15) return 'paid_cash';
  if (r < 17) return 'pending';
  if (r < 18) return 'verify';
  if (r < 19) return 'partial';
  return 'overdue';
}

/** `count` realistic stays filling `beds` (bed labels in order). Gents / ladies / mixed names by category. */
function generated(pg: PgKey, beds: string[], seed: number, opts: { women?: boolean; men?: boolean; maxMonths: number; depositRupees: number }): StaySpec[] {
  const firsts = opts.women ? FIRST.slice(30) : opts.men ? FIRST.slice(0, 30) : FIRST;
  return beds.map((bed, i) => {
    const n = i + seed;
    const name = `${firsts[(n * 7) % firsts.length]} ${LAST[(n * 11) % LAST.length]}`;
    return {
      pg,
      bed,
      name,
      phone: mobile(`${pg}-${bed}`),
      idProofType: PROOFS[n % PROOFS.length],
      monthsAgo: 1 + (n % opts.maxMonths),
      moveInDay: 1 + ((n * 3) % 25),
      depositRupees: opts.depositRupees,
      pay: payFor(n),
    };
  });
}

const labels = (rooms: string[], letters: string[]) => rooms.flatMap((r) => letters.map((l) => `${r}-${l}`));

/** Sai Tech Park (110 beds): 96 residents, last 2 months of history. */
export const TECH_PARK_STAYS = generated(
  'ramesh.tech',
  labels(
    [1, 2, 3, 4, 5].flatMap((f) => Array.from({ length: 11 }, (_, i) => `${f}${String(i + 1).padStart(2, '0')}`)),
    ['A', 'B']
  ).slice(0, 96),
  3,
  { maxMonths: 2, depositRupees: 17000 }
);

/** Qureshi Boys Hostel: the other 19 of its 20 beds (full at the Free limit). */
export const FAIZAN_STAYS = generated(
  'faizan.main',
  [...labels(['101', '102', '103', '104'], ['A', 'B', 'C']), ...labels(['201', '202', '203', '204'], ['A', 'B'])].filter((b) => b !== '201-A'),
  41,
  { men: true, maxMonths: 6, depositRupees: 8000 }
);

/** Malhotra Boys PG: 21 more residents → 22 of 24 beds (above the Free limit of 20 after the downgrade). */
export const VIKRAM_STAYS = generated(
  'vikram.main',
  [...labels(['101', '102', '103', '104'], ['A', 'B', 'C']), ...labels(['203', '204', '205', '206'], ['A', 'B']), '201-B'],
  77,
  { men: true, maxMonths: 5, depositRupees: 9500 }
);

/** Join requests in every state (the ones that became stays are in STAYS via `account.via`). */
export const JOIN_REQUESTS: Array<{
  resident: string;
  pg: PgKey;
  message: string;
  sharing?: '1' | '2' | '3';
  moveInInDays?: number;
  outcome: 'pending' | 'accepted' | 'declined' | 'cancelled';
  declineReason?: string;
  chat?: Array<{ from: 'owner' | 'resident'; text: string }>;
}> = [
  { resident: 'tejas', pg: 'ramesh.main', message: 'Hi, I join a startup in HSR Layout next week. Looking for a 2-sharing room with food. Can move in on the 15th.', sharing: '2', moveInInDays: 7, outcome: 'pending' },
  {
    resident: 'meghna',
    pg: 'lakshmi.main',
    message: 'Working at Cyient, need a safe ladies hostel near Madhapur from the 1st.',
    sharing: '2',
    moveInInDays: 20,
    outcome: 'accepted',
    chat: [
      { from: 'owner', text: 'Hi Meghna, an AC 2-sharing bed in F2 is free from the 1st. ₹10,000/month with 3 meals.' },
      { from: 'resident', text: 'That works. Is the deposit one month?' },
      { from: 'owner', text: 'Yes, ₹20,000 refundable. You can visit on Saturday between 11 and 5.' },
    ],
  },
  { resident: 'priya', pg: 'anitha.main', message: 'Shifting to Chennai for 3 months on a project. Do you have a single room?', sharing: '1', moveInInDays: 30, outcome: 'pending' },
  { resident: 'fatima', pg: 'faizan.main', message: 'Looking for a bed for my brother from next month.', sharing: '3', outcome: 'declined', declineReason: 'Sorry, we are full till March.' },
  { resident: 'fatima', pg: 'anitha.main', message: 'Is there a room available near Adyar?', sharing: '2', outcome: 'cancelled' },
];

export const TICKETS: Array<{ stay: { pg: PgKey; bed: string }; category: 'plumbing' | 'electrical' | 'wifi' | 'furniture' | 'cleaning' | 'appliance' | 'other'; description: string; status: 'open' | 'in_progress' | 'resolved'; by?: string; note?: string }> = [
  { stay: { pg: 'ramesh.main', bed: '102-A' }, category: 'appliance', description: 'Geyser in the 102 bathroom is not heating since morning.', status: 'open' },
  { stay: { pg: 'ramesh.main', bed: '101-A' }, category: 'wifi', description: 'Wi-Fi keeps disconnecting on the first floor after 10 pm.', status: 'in_progress', by: 'manjunath' },
  { stay: { pg: 'ramesh.main', bed: '201-B' }, category: 'electrical', description: 'Switchboard near the bed sparks when the charger is plugged in.', status: 'resolved', by: 'manjunath', note: 'Replaced the 5A socket and checked the wiring.' },
  { stay: { pg: 'ramesh.annexe', bed: 'A1-A' }, category: 'plumbing', description: 'Bathroom tap leaking continuously.', status: 'open' },
  { stay: { pg: 'lakshmi.main', bed: 'G1-A' }, category: 'furniture', description: 'Cupboard door hinge is broken.', status: 'resolved', by: 'saritha', note: 'New hinge fitted.' },
  { stay: { pg: 'lakshmi.main', bed: 'G2-B' }, category: 'cleaning', description: 'Corridor outside G2 not cleaned for two days.', status: 'in_progress', by: 'saritha' },
  { stay: { pg: 'anitha.main', bed: '2-A' }, category: 'other', description: 'Need a second key for the room.', status: 'open' },
];

export const REVIEWS: Array<{ resident: string; pg: PgKey; rating: number; text: string; hiddenByAdmin?: boolean }> = [
  { resident: 'arjun', pg: 'ramesh.main', rating: 5, text: 'Clean rooms, good South Indian food and the warden fixes things the same day. Wi-Fi is fast.' },
  { resident: 'karthik', pg: 'ramesh.main', rating: 3, text: 'Food is good but the first-floor Wi-Fi drops at night.' },
  { resident: 'sneha', pg: 'lakshmi.main', rating: 4, text: 'Safe and well managed. Gate timing is strict but that is fine.' },
  { resident: 'vivek', pg: 'faizan.main', rating: 1, text: 'Worst PG ever, owner is a cheat and a liar!!!', hiddenByAdmin: true },
  { resident: 'aman', pg: 'vikram.main', rating: 4, text: 'Good location near the metro. No food, but plenty of tiffin services nearby.' },
];

export const STAFF_RATINGS: Array<{ resident: string; staff: string; rating: number; note: string }> = [
  { resident: 'arjun', staff: 'manjunath', rating: 5, note: 'Always helpful — fixed my cupboard lock the same day.' },
  { resident: 'siddharth', staff: 'manjunath', rating: 4, note: 'Responds quickly on WhatsApp.' },
  { resident: 'sneha', staff: 'saritha', rating: 5, note: 'Very caring warden.' },
];
