#!/usr/bin/env node
/**
 * One command to load the PGPass demo dataset (seed/) into a database:
 *
 *   npm run seed -- --target=dev                  # project + URL from .env.development
 *   npm run seed -- --target=staging --yes        # project + URL from .env.staging
 *   npm run seed                                  # = --target=emulator: .env.development, forced onto the local emulators
 *   options: --env-file=<path>   use another env file
 *            --no-wipe           keep the previous demo seed
 *            --yes               required for a real (non-emulator) project
 *
 * Where values come from (nothing is hardcoded):
 *   1. variables set on the command line win, e.g.
 *        NEXT_PUBLIC_APP_URL=https://staging.pgpass.in npm run seed -- --target=staging --yes
 *   2. then the target's env file (.env.development / .env.staging / --env-file);
 *   3. emulator hosts, if not set, from this project's firebase.json ports.
 * NEXT_PUBLIC_APP_URL (pass links, login links) and NEXT_PUBLIC_FIREBASE_PROJECT_ID
 * are REQUIRED — the run stops with a clear message instead of guessing.
 *
 * Safety: refuses any production-looking project (id contains "prod", or the
 * project of .env.production); a real project needs --yes and an https URL;
 * email / SMS / Gmail senders are switched OFF for the run. It only ever deletes
 * the previous demo seed's own accounts and data (seed/run.ts wipePreviousSeed).
 */
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=');
    return [k, v.length ? v.join('=') : true];
  })
);
const target = String(args.target || 'emulator');
const fail = (msg) => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};

function readEnv(file) {
  const p = path.isAbsolute(file) ? file : path.join(root, file);
  if (!existsSync(p)) return null;
  const env = {};
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

if (!['emulator', 'dev', 'staging'].includes(target)) fail(`Unknown --target=${target}. Use dev, staging or emulator.`);

// 1. env file for the target, 2. command-line variables on top (they win).
const envFile = typeof args['env-file'] === 'string' ? args['env-file'] : target === 'staging' ? '.env.staging' : '.env.development';
const fileEnv = readEnv(envFile);
if (!fileEnv && target !== 'emulator') fail(`${envFile} not found — copy ${envFile}.example and fill it in (or pass --env-file=…).`);
const env = { ...(fileEnv ?? {}), ...process.env };

const emulator = target === 'emulator' || String(env.NEXT_PUBLIC_USE_EMULATORS) === 'true';
const project = env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || '';
if (!project) fail(`NEXT_PUBLIC_FIREBASE_PROJECT_ID is not set (looked in the command line and ${envFile}).`);

// The app URL every pass link / login link is built from.
const appUrl = (env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
let parsed;
try {
  parsed = new URL(appUrl);
} catch {
  fail(`NEXT_PUBLIC_APP_URL is not set or not a URL (looked in the command line and ${envFile}).\n  Example: NEXT_PUBLIC_APP_URL=https://staging.your-domain.in npm run seed -- --target=${target}${target === 'emulator' ? '' : ' --yes'}`);
}
env.NEXT_PUBLIC_APP_URL = appUrl;

if (emulator) {
  // Emulator hosts: command line / env file, else this project's firebase.json ports.
  const fb = JSON.parse(readFileSync(path.join(root, 'firebase.json'), 'utf8')).emulators ?? {};
  const host = (name) => (fb[name]?.port ? `${fb[name].host || '127.0.0.1'}:${fb[name].port}` : '');
  env.NEXT_PUBLIC_USE_EMULATORS = 'true';
  env.FIRESTORE_EMULATOR_HOST ||= host('firestore');
  env.FIREBASE_AUTH_EMULATOR_HOST ||= host('auth');
  if (!env.FIRESTORE_EMULATOR_HOST || !env.FIREBASE_AUTH_EMULATOR_HOST) fail('Emulator hosts not found (set FIRESTORE_EMULATOR_HOST / FIREBASE_AUTH_EMULATOR_HOST or the ports in firebase.json).');
  try {
    await fetch(`http://${env.FIRESTORE_EMULATOR_HOST}/`);
  } catch {
    fail(`The Firestore emulator is not running at ${env.FIRESTORE_EMULATOR_HOST}. Start it first:\n  firebase emulators:start --only auth,firestore --project ${project}`);
  }
} else {
  delete env.FIRESTORE_EMULATOR_HOST;
  delete env.FIREBASE_AUTH_EMULATOR_HOST;
  env.NEXT_PUBLIC_USE_EMULATORS = 'false';
  // Production guard (allow-list, not deny-list): the project id must LOOK like a
  // non-production project, and must never be the production project named in
  // .env.production or .env.production.example. Anything else needs an explicit
  // SEED_ALLOW_PROJECT=<exact id> on the command line.
  const prodProjects = ['.env.production', '.env.production.example']
    .map((f) => readEnv(f)?.NEXT_PUBLIC_FIREBASE_PROJECT_ID)
    .filter(Boolean);
  if (/prod/i.test(project) || prodProjects.includes(project)) fail(`"${project}" is the PRODUCTION project. The demo seed never runs there.`);
  const looksNonProd = /(^|[-_])(demo|dev|development|staging|stage|qa|test|testing|sandbox|preview)([-_]|$)/i.test(project);
  if (!looksNonProd && process.env.SEED_ALLOW_PROJECT !== project) {
    fail(`"${project}" doesn't look like a dev / staging project (its id has no demo/dev/staging/qa/test).\n  If it really is a non-production project, re-run with SEED_ALLOW_PROJECT=${project} in front of the command.`);
  }
  if (!env.FIREBASE_ADMIN_CREDENTIALS_B64) fail(`FIREBASE_ADMIN_CREDENTIALS_B64 is empty in ${envFile} (base64 of the service-account JSON).`);
  if (parsed.protocol !== 'https:' && !args['allow-http']) fail(`NEXT_PUBLIC_APP_URL for a deployed project should be https (got ${appUrl}). Pass --allow-http if that is intended.`);
  if (!args.yes) {
    fail(
      `This writes ~5,000 documents and ~40 logins into "${project}" (inside the Spark free plan's 20k writes/day),\n` +
        `first deleting the previous demo seed. Pass links will point at ${appUrl}. Re-run with --yes to continue.`
    );
  }
  env.SEED_CONFIRMED_PROJECT = project;
}

// Nothing leaves the building during a seed run.
for (const k of ['RESEND_API_KEY', 'SMS_API_URL', 'SMS_API_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) env[k] = '';
if (args['no-wipe']) env.SEED_NO_WIPE = '1';
env.SEED_TARGET = emulator ? 'emulator' : target;

console.log(`\nSeed target: ${emulator ? `local emulator (${env.FIRESTORE_EMULATOR_HOST})` : target} · project ${project} · app ${appUrl}`);
const r = spawnSync('npx', ['vitest', 'run', '-c', 'vitest.seed.config.ts'], { cwd: root, env, stdio: 'inherit' });
if (r.error) fail(`Could not start the seeder: ${r.error.message}`);
process.exit(r.status ?? 1);
