/**
 * Standalone seeder for MANUAL app testing. Run with:
 *   npm run mock:seed           # boots a throwaway emulator around it
 *   npm run mock:seed:running   # against an emulator you already started
 *
 * It's a one-assertion vitest spec purely so it can reuse the mock config's
 * `server-only` stub + `@` alias without any extra tooling. After it runs the
 * emulator holds the full scenario and the app (started with the emulator env)
 * lets you log into every panel as the mock accounts.
 */
import { it, expect } from 'vitest';
import { seed } from './seed';
import { IDS, MOCK_PASSWORD } from './data/ids';
import { refs } from './data/fixtures';

it('seeds the emulator for manual testing', async () => {
  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
  process.env.NEXT_PUBLIC_USE_EMULATORS ||= 'true';

  const summary = await seed();
  expect(summary.docs).toBeGreaterThan(0);

  const lines = [
    '',
    '✅ Emulator seeded (LOCAL ONLY — no real database was touched).',
    `   ${summary.users} auth users · ${summary.docs} firestore docs · period ${refs.period}`,
    '',
    `   Password for ALL accounts: ${MOCK_PASSWORD}`,
    `   ADMIN    → ${IDS.admin.email}`,
    `   OWNER A  → ${IDS.ownerA.email}  (Sunrise Coliving — fully populated)`,
    `   OWNER B  → ${IDS.ownerB.email}  (Green Nest PG — isolation target)`,
    `   STAFF A  → ${IDS.staffA.email}  (warden of Owner A)`,
    `   RESIDENT → ${IDS.residentA1.email}`,
    '',
    `   Resident portal: /t/${refs.portalTokens.A1}   PIN: ${IDS.residentA1.phone.slice(-4)}`,
    '',
  ];
  console.log(lines.join('\n'));
}, 90_000);
