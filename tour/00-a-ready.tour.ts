import { expect, test } from '@playwright/test';
import path from 'node:path';
import { TOUR_OUT } from './seed';

/**
 * Runs first (and alone with `npm run tour -- --seed-only`): the mock data is
 * already seeded by globalSetup; this just confirms the app answers and points
 * at the login sheet.
 */
test('app is up and the mock data is loaded', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.status()).toBeLessThan(500);
  console.log(`[tour] Sign in with the accounts in ${path.join(TOUR_OUT, 'credentials.md')}`);
});
