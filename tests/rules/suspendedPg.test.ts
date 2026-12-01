import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { OWNER_A, OWNER_B, db, seed, startEnv } from './helpers';

/**
 * When an admin suspends a PG (owners/{id}.accountStatus = 'suspended'), its
 * wardens lose live Firestore reads immediately — not only API access.
 */
let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await startEnv('demo-rules-suspended-pg');
  await seed(env, {
    [`owners/${OWNER_A}`]: { accountStatus: 'suspended' },
    [`owners/${OWNER_B}`]: { accountStatus: 'active' },
    'beds/a1': { ownerId: OWNER_A },
    'beds/b1': { ownerId: OWNER_B },
    'tenants/a1': { ownerId: OWNER_A },
    'tenants/b1': { ownerId: OWNER_B },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

describe('staff of a suspended PG', () => {
  it('cannot read beds or residents (doc or list)', async () => {
    await assertFails(db(env, 'staffA').doc('beds/a1').get());
    await assertFails(db(env, 'staffA').collection('beds').where('ownerId', '==', OWNER_A).limit(50).get());
    await assertFails(db(env, 'staffA').doc('tenants/a1').get());
  });

  it('staff of an ACTIVE PG keep access', async () => {
    await assertSucceeds(db(env, 'staffB').doc('beds/b1').get());
    await assertSucceeds(db(env, 'staffB').doc('tenants/b1').get());
  });
});
