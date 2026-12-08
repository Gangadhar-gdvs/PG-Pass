/**
 * Vitest entry for the demo seeder — start it with `npm run seed` (scripts/seed.mjs),
 * never directly. Re-checks the safety gate before touching any database.
 */
import { it, expect } from 'vitest';
import { mkdirSync, writeFileSync } from 'fs';
import path from 'path';
import { appBaseUrl, runSeed } from './run';

it('seeds the demo dataset through the production services', async () => {
  const project = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '';
  const emulator = !!process.env.FIRESTORE_EMULATOR_HOST;
  if (!emulator && process.env.SEED_CONFIRMED_PROJECT !== project) {
    throw new Error('Refusing to seed: start the seeder with `npm run seed -- --target=… --yes`.');
  }
  if (/prod/i.test(project) || project === 'pg-pass') throw new Error(`Refusing to seed the production project (${project}).`);
  appBaseUrl(); // fail fast — every pass / login link is built from it

  const started = Date.now();
  const log = (m: string) => console.log(`  · ${m}  (${((Date.now() - started) / 1000).toFixed(0)}s)`);
  console.log(`\nSeeding ${emulator ? 'the local emulator' : `project "${project}"`}…`);
  const summary = await runSeed(log, { wipe: process.env.SEED_NO_WIPE !== '1' });

  const out = path.resolve(__dirname, 'output');
  mkdirSync(out, { recursive: true });
  const file = `credentials-${process.env.SEED_TARGET || (emulator ? 'emulator' : 'project')}-${project}.md`;
  writeFileSync(path.join(out, file), summary.credentials);
  console.log(`\n✅ Seeded ${summary.owners} owners, ${summary.pgs} PGs, ${summary.stays} stays in ${((Date.now() - started) / 1000).toFixed(0)}s`);
  console.log(`   Logins + pass links (${appBaseUrl()}): seed/output/${file}\n`);
  expect(summary.stays).toBeGreaterThan(100);
  const failed = summary.checks.filter((c) => !c.ok);
  expect(failed, `Isolation checks failed: ${failed.map((c) => c.name).join('; ')}`).toEqual([]);
});
