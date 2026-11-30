/**
 * Stable identifiers for the mock scenario. Everything keys off these so the
 * seed and the flow runners agree without passing state around.
 *
 * Scenario shape (deliberately covers cross-account isolation):
 *   - 1 SUPER admin (platform operator)
 *   - OWNER_A: a fully-populated PG (beds, residents, rent in every status,
 *     staff, deposits, maintenance, notices, visitors, guest, expenses)
 *   - OWNER_B: a second, smaller PG — used to PROVE owner A can never see or
 *     mutate owner B's data (and vice-versa)
 *   - Residents belong to their respective owners; one resident per owner also
 *     has a portal token + PIN so the resident/portal flow can run.
 */

export const IDS = {
  admin: {
    uid: 'mock-admin-super',
    email: 'admin@pgpass.mock',
  },
  ownerA: {
    uid: 'mock-owner-a',
    email: 'owner.a@pgpass.mock',
    phone: '9000000001',
  },
  ownerB: {
    uid: 'mock-owner-b',
    email: 'owner.b@pgpass.mock',
    phone: '9000000002',
  },
  staffA: {
    uid: 'mock-staff-a',
    email: 'staff.a@pgpass.mock',
    phone: '9000000011',
  },
  // Residents of owner A
  residentA1: {
    uid: 'mock-resident-a1',
    email: 'resident.a1@pgpass.mock',
    phone: '9000000101',
  },
  residentA2: {
    uid: 'mock-resident-a2',
    email: 'resident.a2@pgpass.mock',
    phone: '9000000102',
  },
  residentA3: {
    // overdue + no email → WhatsApp-only path
    uid: 'mock-resident-a3',
    phone: '9000000103',
  },
  // Resident of owner B (isolation target)
  residentB1: {
    uid: 'mock-resident-b1',
    email: 'resident.b1@pgpass.mock',
    phone: '9000000201',
  },
} as const;

/** Shared test password for every mock Auth user (emulator only). */
export const MOCK_PASSWORD = 'MockPass!2026';

/** Portal PIN used by the resident/portal payment-claim flow. */
export const MOCK_PORTAL_PIN = '4321';
