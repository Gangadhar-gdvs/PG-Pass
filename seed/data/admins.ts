import { email, firebaseUid } from './contact';

/**
 * PLATFORM ADMINS. Cases: the super admin (bootstrapped like
 * scripts/bootstrapAdmin.ts), limited admins with different permission sets,
 * and a suspended admin. Their actions (approve / reject upgrades, suspend an
 * owner, switch PG features off, hide a review, reply to support) are run by
 * seed/run.ts through the admin services.
 */
export interface AdminSpec {
  key: string;
  uid: string;
  name: string;
  email: string;
  role: 'super' | 'admin';
  permissions?: Array<'platform.view' | 'pg.manage' | 'subscriptions.manage' | 'support.manage' | 'reviews.moderate' | 'logs.view'>;
  status?: 'active' | 'suspended';
}

export const ADMINS: AdminSpec[] = [
  { key: 'aditya', uid: firebaseUid('admin:aditya'), name: 'Aditya Rao', email: email('aditya.rao.pgpass'), role: 'super' },
  { key: 'neha', uid: firebaseUid('admin:neha'), name: 'Neha Bhatia', email: email('neha.bhatia.support'), role: 'admin', permissions: ['platform.view', 'support.manage', 'logs.view'] },
  { key: 'vikas', uid: firebaseUid('admin:vikas'), name: 'Vikas Iyer', email: email('vikas.iyer.finance'), role: 'admin', permissions: ['platform.view', 'subscriptions.manage'] },
  { key: 'divya', uid: firebaseUid('admin:divya'), name: 'Divya Krishnan', email: email('divya.krishnan.trust'), role: 'admin', permissions: ['platform.view', 'pg.manage', 'reviews.moderate'] },
  { key: 'rohan', uid: firebaseUid('admin:rohan'), name: 'Rohan Sinha', email: email('rohan.sinha.ops'), role: 'admin', permissions: ['platform.view'], status: 'suspended' },
];

/** Browser errors the platform received (folded per hour into one log with a count). */
export const CLIENT_ERRORS = [
  { message: "TypeError: Cannot read properties of undefined (reading 'roomNumber')", code: 'CLIENT_ERROR', route: '/beds', times: 7, userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36' },
  { message: 'ChunkLoadError: Loading chunk 412 failed.', code: 'CHUNK_LOAD', route: '/resident/home', times: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile Safari/604.1' },
];
