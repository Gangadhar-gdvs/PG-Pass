import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { OWNER_A, db, seed, startEnv } from './helpers';

/**
 * Admin data read straight from Firestore follows the same per-admin
 * permissions as the API: support chats need support.manage, upgrade requests
 * subscriptions.manage, the audit log logs.view. Super admins (and claim-only
 * legacy admins without an admin_users doc) hold all; suspended admins none.
 */
let env: RulesTestEnvironment;
const admin = (uid: string) => env.authenticatedContext(uid, { admin: true }).firestore();

beforeAll(async () => {
  env = await startEnv('demo-rules-admin-perms');
  await seed(env, {
    'admin_users/sup': { role: 'super', permissions: [], accountStatus: 'active' },
    'admin_users/support': { role: 'admin', permissions: ['platform.view', 'support.manage'], accountStatus: 'active' },
    'admin_users/viewer': { role: 'admin', permissions: ['platform.view'], accountStatus: 'active' },
    'admin_users/billing': { role: 'admin', permissions: ['subscriptions.manage', 'logs.view'], accountStatus: 'active' },
    'admin_users/gone': { role: 'super', permissions: [], accountStatus: 'suspended' },
    [`support_threads/${OWNER_A}`]: { ownerId: OWNER_A },
    [`support_threads/${OWNER_A}/messages/m1`]: { text: 'hi' },
    'subscription_requests/r1': { ownerId: OWNER_A, status: 'pending' },
    'audit_logs/l1': { action: 'x' },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

describe('per-admin permissions in the rules', () => {
  it('support chats: super + support admins only', async () => {
    await assertSucceeds(admin('sup').doc(`support_threads/${OWNER_A}`).get());
    await assertSucceeds(admin('support').collection(`support_threads/${OWNER_A}/messages`).limit(10).get());
    await assertSucceeds(admin('legacy-claim-only').doc(`support_threads/${OWNER_A}`).get());
    await assertFails(admin('viewer').doc(`support_threads/${OWNER_A}`).get());
    await assertFails(admin('viewer').collection('support_threads').limit(10).get());
    await assertFails(admin('billing').doc(`support_threads/${OWNER_A}/messages/m1`).get());
    await assertFails(admin('gone').doc(`support_threads/${OWNER_A}`).get());
    // the owner still reads their own thread
    await assertSucceeds(db(env, 'ownerA').doc(`support_threads/${OWNER_A}`).get());
  });

  it('upgrade requests need subscriptions.manage; audit log needs logs.view', async () => {
    await assertSucceeds(admin('billing').doc('subscription_requests/r1').get());
    await assertSucceeds(admin('billing').doc('audit_logs/l1').get());
    await assertFails(admin('support').doc('subscription_requests/r1').get());
    await assertFails(admin('viewer').doc('audit_logs/l1').get());
    await assertSucceeds(admin('sup').doc('audit_logs/l1').get());
    await assertSucceeds(db(env, 'ownerA').doc('subscription_requests/r1').get());
  });
});
