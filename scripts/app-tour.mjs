#!/usr/bin/env node
/**
 * App tour runner — one command that:
 *   1. starts the Firebase emulators (Auth + Firestore) if they aren't running,
 *   2. starts the app on http://localhost:5000 if it isn't running,
 *   3. seeds realistic mock data (tour/data.ts) into the emulator,
 *   4. drives a real Chrome through every panel, page, link and main flow
 *      (visible cursor, typing, clicks) — headless by default,
 *   5. writes tour-results/summary.md + an HTML report with videos,
 *   6. stops whatever it started (unless --keep).
 *
 * Usage:
 *   npm run tour                      # full tour in the background (headless)
 *   npm run tour -- --headed --slow   # watch it: real browser window, human pace
 *   npm run tour -- --only=owner,admin
 *   npm run tour -- --seed-only --keep   # just load the mock data, leave the app running
 *
 * Options: --headed · --slow · --keep · --seed-only · --no-video · --open
 *          --only=public,owner,staff,resident,join,admin,mobile · --port=5000
 *
 * Never touches real data: it only talks to local emulators, the dev server it
 * starts has every outbound channel (email/SMS/Gmail) blanked, and the seed
 * only deletes `tour-*` data.
 */
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tour-results');
// Server logs live OUTSIDE the watched project tree: the dev server watches the
// project, so writing its own log there fed back into rebuild → reload loops.
const LOGS = path.join(ROOT, 'node_modules', '.cache', 'pgpass-tour', 'logs');
mkdirSync(LOGS, { recursive: true });

// ---------------------------------------------------------------------------
// Args
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
};
if (flag('help') || flag('h')) {
  console.log(
    'Usage: npm run tour -- [--headed] [--slow] [--keep] [--seed-only] [--no-video] [--open] [--only=owner,admin,...] [--port=5000]'
  );
  process.exit(0);
}
const PORT = Number(opt('port', '5000'));
const BASE = `http://localhost:${PORT}`;
const DEFAULT_PROJECT = 'demo-pgpass';
const FS_HOST = '127.0.0.1:8080';
const AUTH_HOST = '127.0.0.1:9099';

const SPECS = {
  public: '00-public',
  owner: '10-owner',
  staff: '20-staff',
  resident: '30-resident',
  join: '40-join-flow',
  admin: '50-admin',
  mobile: '60-mobile',
};
// Some parts reuse a session another part signs in with.
const NEEDS = { join: ['owner'], mobile: ['owner', 'resident', 'admin'] };

const started = [];
const log = (msg) => console.log(`\x1b[35m[tour]\x1b[0m ${msg}`);
const warn = (msg) => console.log(`\x1b[33m[tour]\x1b[0m ${msg}`);
const fail = (msg) => {
  console.error(`\x1b[31m[tour]\x1b[0m ${msg}`);
  cleanup();
  process.exit(1);
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const portOpen = (hostPort) =>
  new Promise((resolve) => {
    const [host, port] = hostPort.split(':');
    const s = net.connect({ host, port: Number(port) });
    s.setTimeout(1500);
    s.once('connect', () => (s.destroy(), resolve(true)));
    s.once('error', () => resolve(false));
    s.once('timeout', () => (s.destroy(), resolve(false)));
  });

async function httpOk(url, timeoutMs = 5000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    return res.status < 500 ? res : null;
  } catch {
    return null;
  }
}

async function waitFor(what, check, timeoutMs, proc) {
  const until = Date.now() + timeoutMs;
  let dots = 0;
  while (Date.now() < until) {
    if (await check()) {
      if (dots) process.stdout.write('\n');
      return true;
    }
    if (proc && proc.exitCode !== null) {
      if (dots) process.stdout.write('\n');
      return false;
    }
    process.stdout.write(dots++ % 10 === 0 ? `\x1b[35m[tour]\x1b[0m waiting for ${what} ` : '.');
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (dots) process.stdout.write('\n');
  return false;
}

function startBackground(name, cmd, cmdArgs, env) {
  const file = path.join(LOGS, `${name}.log`);
  // Write straight to the log file (not through a pipe to this process): with
  // --keep this runner exits, and a server writing into an unread pipe blocks.
  const fd = openSync(file, 'w');
  const child = spawn(cmd, cmdArgs, { cwd: ROOT, env: { ...process.env, ...env }, detached: true, stdio: ['ignore', fd, fd] });
  closeSync(fd);
  child.unref();
  started.push({ name, child });
  log(`started ${name} in the background (log: ${path.relative(ROOT, file)})`);
  return child;
}

function cleanup() {
  if (flag('keep')) {
    if (started.length) {
      log(`--keep: leaving ${started.map((s) => s.name).join(' + ')} running. Stop them with:`);
      log(`  kill -TERM ${started.map((s) => `-${s.child.pid}`).join(' ')}`);
    }
    return;
  }
  for (const { name, child } of started.reverse()) {
    if (child.exitCode !== null) continue;
    try {
      process.kill(-child.pid, 'SIGTERM'); // whole process group (next/firebase spawn children)
      log(`stopped ${name}`);
    } catch {
      /* already gone */
    }
  }
}
process.on('SIGINT', () => {
  warn('interrupted');
  cleanup();
  process.exit(130);
});

// ---------------------------------------------------------------------------
// 1. Emulators
// ---------------------------------------------------------------------------
async function ensureEmulators() {
  if ((await portOpen(FS_HOST)) && (await portOpen(AUTH_HOST))) {
    log('Firebase emulators already running (Firestore :8080, Auth :9099)');
    return;
  }
  const hasFirebase = spawnSync('firebase', ['--version'], { stdio: 'ignore' }).status === 0;
  const [cmd, pre] = hasFirebase ? ['firebase', []] : ['npx', ['--yes', 'firebase-tools']];
  const child = startBackground('emulators', cmd, [...pre, 'emulators:start', '--only', 'auth,firestore', '--project', DEFAULT_PROJECT], {});
  const ok = await waitFor('the emulators', async () => (await portOpen(FS_HOST)) && (await portOpen(AUTH_HOST)), 180_000, child);
  if (!ok) fail(`The emulators did not start — see ${path.relative(ROOT, path.join(LOGS, 'emulators.log'))} (Java 11+ is required).`);
}

// ---------------------------------------------------------------------------
// 2. App server
// ---------------------------------------------------------------------------
async function projectOfRunningApp() {
  const res = await httpOk(`${BASE}/firebase-messaging-sw.js`, 60_000);
  if (!res) return null;
  const text = await res.text().catch(() => '');
  return text.match(/projectId["']?\s*:\s*["']([^"']+)["']/)?.[1] ?? null;
}

async function ensureApp() {
  if (await httpOk(`${BASE}/api/health`)) {
    const project = (await projectOfRunningApp()) || DEFAULT_PROJECT;
    log(`app already running at ${BASE} (Firebase project "${project}") — reusing it`);
    if (project !== DEFAULT_PROJECT) {
      warn(`the running app uses project "${project}", so the tour data (all ids start with tour-) goes there.`);
    }
    warn('reusing your server: make sure it points at the emulators and has no real RESEND/SMS/Gmail keys set.');
    return project;
  }
  const child = startBackground('app', 'npx', ['next', 'dev', '-p', String(PORT), '-H', 'localhost'], {
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: DEFAULT_PROJECT,
    NEXT_PUBLIC_USE_EMULATORS: 'true',
    NEXT_PUBLIC_APP_URL: BASE,
    FIRESTORE_EMULATOR_HOST: FS_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
    // Mock data uses example.com addresses, but never send anything anyway.
    RESEND_API_KEY: '',
    SMS_API_URL: '',
    SMS_API_KEY: '',
    GOOGLE_CLIENT_ID: '',
    GOOGLE_CLIENT_SECRET: '',
    NEXT_TELEMETRY_DISABLED: '1',
  });
  const ok = await waitFor(`the app on ${BASE}`, async () => !!(await httpOk(`${BASE}/api/health`)), 240_000, child);
  if (!ok) {
    fail(
      `The app did not start — see ${path.relative(ROOT, path.join(LOGS, 'app.log'))}. ` +
        'If it says "Another next dev server is already running", stop that server or run the tour against it (start it on --port).'
    );
  }
  // First visit compiles each route; warm the public ones so the tour's first steps aren't slow.
  log('warming up pages (first compile)…');
  for (const p of ['/?home', '/login', '/resident/login', '/admin', '/privacy', '/terms']) await httpOk(`${BASE}${p}`, 120_000);
  // Compile the sign-in API too: on a cold dev server the very first sign-in
  // could lose its body while the route compiled ("Invalid JSON body").
  await fetch(`${BASE}/api/auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(120_000),
  }).catch(() => {});
  return DEFAULT_PROJECT;
}

// ---------------------------------------------------------------------------
// 3–5. Seed + tour
// ---------------------------------------------------------------------------
function selectedSpecs() {
  const only = opt('only', '');
  if (!only) return [];
  const want = new Set(only.split(',').map((s) => s.trim()).filter(Boolean));
  for (const w of [...want]) {
    if (!SPECS[w]) fail(`Unknown --only value "${w}". Use: ${Object.keys(SPECS).join(', ')}`);
    for (const dep of NEEDS[w] || []) {
      if (!want.has(dep)) log(`"${w}" reuses the ${dep} sign-in, adding "${dep}"`);
      want.add(dep);
    }
  }
  return Object.entries(SPECS)
    .filter(([k]) => want.has(k))
    .map(([, file]) => `tour/${file}.tour.ts`);
}

/** Playwright records videos with its own small ffmpeg build; without it every page fails to open. */
function videoAvailable() {
  const r = spawnSync('npx', ['playwright', 'install', '--dry-run', 'ffmpeg'], { cwd: ROOT, encoding: 'utf8' });
  const dir = (r.stdout || '').match(/Install location:\s*(.+)/)?.[1]?.trim();
  return !!dir && existsSync(dir);
}

async function main() {
  log('PG-Pass app tour');
  let video = !flag('no-video');
  if (video && !flag('seed-only') && !videoAvailable()) {
    video = false;
    warn('videos are off: Playwright\'s ffmpeg is not installed. Run `npx playwright install ffmpeg` once (small download, Playwright\'s own cache) to record videos.');
  }
  await ensureEmulators();
  const project = await ensureApp();

  const pwArgs = ['playwright', 'test', '-c', 'playwright.tour.config.ts'];
  if (flag('seed-only')) pwArgs.push('tour/00-a-ready.tour.ts');
  else pwArgs.push(...selectedSpecs());
  if (flag('headed')) pwArgs.push('--headed');

  const env = {
    ...process.env,
    TOUR_PROJECT_ID: project,
    TOUR_BASE_URL: BASE,
    TOUR_PACE: flag('slow') || flag('headed') ? 'human' : 'fast',
    TOUR_VIDEO: video ? 'on' : 'off',
    FIRESTORE_EMULATOR_HOST: FS_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST,
  };
  log(flag('seed-only') ? 'seeding mock data…' : `running the tour (${flag('headed') ? 'watch the browser window' : 'headless, in the background'})…`);
  const pw = spawnSync('npx', pwArgs, { cwd: ROOT, env, stdio: 'inherit' });

  const summary = path.join(OUT, 'summary.md');
  console.log('');
  log(`mock logins:   ${path.relative(ROOT, path.join(OUT, 'credentials.md'))}`);
  if (!flag('seed-only')) {
    if (existsSync(summary)) log(`results:       ${path.relative(ROOT, summary)}`);
    log(`report+videos: npx playwright show-report ${path.relative(ROOT, path.join(OUT, 'report'))}`);
    if (flag('open') && process.platform === 'darwin') spawn('open', [path.join(OUT, 'report', 'index.html')], { detached: true, stdio: 'ignore' }).unref();
  }
  cleanup();
  process.exit(pw.status ?? 1);
}

main().catch((e) => fail(e?.stack || String(e)));
