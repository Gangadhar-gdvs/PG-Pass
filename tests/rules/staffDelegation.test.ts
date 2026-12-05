import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { OWNER_A, OWNER_B, db, seed, startEnv } from './helpers';

/**
 * Admin turns OFF "Staff delegation" for a PG (owners/{id}.features.staff = false):
 * its wardens lose live Firestore reads at once (the API refuses them too). The
 * owner is unaffected, and other PGs' staff keep access (fail-open default).
 */
let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await startEnv('demo-rules-staff-delegation');
  await seed(env, {
    [`owners/${OWNER_A}`]: { accountStatus: 'active', features: { staff: false, guests: true } },
    [`owners/${OWNER_B}`]: { accountStatus: 'active' }, // no features map → on
    'beds/a1': { ownerId: OWNER_A },
    'beds/b1': { ownerId: OWNER_B },
    'tenants/a1': { ownerId: OWNER_A },
    'tenants/b1': { ownerId: OWNER_B },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

describe('staff delegation switched off for a PG', () => {
  it('its staff cannot read beds or residents (doc or list)', async () => {
    await assertFails(db(env, 'staffA').doc('beds/a1').get());
    await assertFails(db(env, 'staffA').collection('beds').where('ownerId', '==', OWNER_A).limit(50).get());
    await assertFails(db(env, 'staffA').doc('tenants/a1').get());
  });

  it('the owner keeps full access', async () => {
    await assertSucceeds(db(env, 'ownerA').doc('beds/a1').get());
    await assertSucceeds(db(env, 'ownerA').doc('tenants/a1').get());
  });

  it('staff of a PG without the switch set keep access (fail-open)', async () => {
    await assertSucceeds(db(env, 'staffB').doc('beds/b1').get());
    await assertSucceeds(db(env, 'staffB').doc('tenants/b1').get());
  });
});
