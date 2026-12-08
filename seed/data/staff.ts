import type { OwnerKey, PgKey } from './types';
import { email } from './contact';

/**
 * STAFF (wardens) and the day-to-day operations they run. Cases:
 *  - full-access warden, rent-only warden, residents/beds warden
 *  - a SUSPENDED warden (sign-in refused)
 *  - a warden at a PG where the admin switched staff access OFF (anitha)
 *  - Free-plan owners have no staff (0 allowed)
 */
export interface StaffSpec {
  key: string;
  /** Firebase creates the login when the owner invites the warden (staffService.inviteStaff). */
  owner: OwnerKey;
  name: string;
  email: string;
  phone: string;
  permissions: Array<'collect_rent' | 'manage_tenants' | 'manage_beds' | 'manage_guests' | 'manage_maintenance' | 'manage_expenses' | 'manage_photos' | 'view_analytics'>;
  status?: 'active' | 'suspended';
}

export const STAFF: StaffSpec[] = [
  {
    key: 'manjunath',
    owner: 'ramesh',
    name: 'Basavaraj K',
    email: email('basavaraj.k1990'),
    phone: '9741125563',
    permissions: ['collect_rent', 'manage_guests', 'manage_maintenance', 'view_analytics'],
  },
  {
    key: 'shabana',
    owner: 'ramesh',
    name: 'Shabana Parveen',
    email: email('shabana.parveen86'),
    phone: '9901346672',
    permissions: ['manage_tenants', 'manage_beds', 'manage_photos', 'manage_expenses'],
  },
  {
    key: 'prakash',
    owner: 'ramesh',
    name: 'Prakash R',
    email: email('prakashr.blr'),
    phone: '9663201148',
    permissions: ['collect_rent'],
    status: 'suspended',
  },
  {
    key: 'saritha',
    owner: 'lakshmi',
    name: 'Saritha Reddy',
    email: email('saritha.reddy.hyd'),
    phone: '9963314408',
    permissions: ['collect_rent', 'manage_tenants', 'manage_beds', 'manage_guests', 'manage_maintenance', 'manage_expenses', 'manage_photos', 'view_analytics'],
  },
  {
    key: 'murugan',
    owner: 'anitha',
    name: 'Murugan S',
    email: email('murugans.chennai'),
    phone: '9884450927',
    permissions: ['collect_rent', 'manage_maintenance'],
  },
  {
    key: 'kiran',
    owner: 'kavya',
    name: 'Kiran Poojary',
    email: email('kiranpoojary07'),
    phone: '9900887123',
    permissions: ['collect_rent', 'manage_tenants', 'manage_guests', 'manage_maintenance'],
  },
];

/** Warden tasks: open, done, overdue, unassigned. */
export const TASKS: Array<{ owner: OwnerKey; by: string; title: string; note?: string; assignTo?: string; dueInDays?: number; done?: boolean }> = [
  { owner: 'ramesh', by: 'ramesh', title: 'Get the RO purifier serviced', note: 'Aquaguard service due — call 1800-209-1800.', assignTo: 'manjunath', dueInDays: 2 },
  { owner: 'ramesh', by: 'ramesh', title: 'Collect pending rent from room 102', assignTo: 'manjunath', dueInDays: -3 },
  { owner: 'ramesh', by: 'ramesh', title: 'Replace tube light in 1st-floor corridor', assignTo: 'shabana', dueInDays: 1, done: true },
  { owner: 'ramesh', by: 'manjunath', title: 'Order 20 kg rice and dal for the kitchen', dueInDays: 0 },
  { owner: 'lakshmi', by: 'lakshmi', title: 'Renew CCTV AMC', note: 'Quote from SecureEye: ₹6,500/year.', assignTo: 'saritha', dueInDays: 10 },
  { owner: 'kavya', by: 'kavya', title: 'Prepare handover inventory list', assignTo: 'kiran', dueInDays: 20 },
];

/** Visitor register: checked in now, and already left. */
export const VISITORS: Array<{ owner: OwnerKey; by: string; name: string; phone?: string; purpose: string; visiting?: string; room?: string; checkedOut?: boolean }> = [
  { owner: 'ramesh', by: 'manjunath', name: 'Suresh Reddy', phone: '9845533210', purpose: 'Parent visit', visiting: 'Arjun Reddy', room: '101', checkedOut: true },
  { owner: 'ramesh', by: 'manjunath', name: 'Swiggy Instamart delivery', purpose: 'Delivery', room: '202' },
  { owner: 'ramesh', by: 'ramesh', name: 'Raghu (Urban Company)', phone: '9632014587', purpose: 'AC service', room: '201' },
  { owner: 'lakshmi', by: 'saritha', name: 'Padma Reddy', phone: '9440123986', purpose: 'Mother visiting', visiting: 'Sneha Varma', room: 'G1', checkedOut: true },
];

/** Short-stay guests: one staying now, one already checked out. */
export const GUESTS: Array<{ pg: PgKey; by: string; bed: string; name: string; phone: string; fromDaysAgo: number; nights: number; ratePerNight: number; paid: boolean; checkOut?: boolean; notes?: string }> = [
  { pg: 'ramesh.annexe', by: 'manjunath', bed: 'A4-B', name: 'Sanjay Kulkarni', phone: '9823316604', fromDaysAgo: 1, nights: 3, ratePerNight: 800, paid: true, notes: 'Interview at Embassy TechVillage' },
  { pg: 'lakshmi.main', by: 'saritha', bed: 'F3-A', name: 'Ritika Jain', phone: '9958014472', fromDaysAgo: 6, nights: 2, ratePerNight: 900, paid: true, checkOut: true },
];
