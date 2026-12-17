#!/usr/bin/env node
/**
 * Live end-to-end check of the RUNNING app on the demo seed (seed/README.md):
 * a real Chrome signs in as every role and walks every panel and the main
 * flows — owner (all plan states), wardens, residents, pass (no account),
 * admins — and reports page crashes, error screens and 5xx API responses.
 *
 *   firebase emulators:start --only auth,firestore --project demo-pgpass
 *   NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-pgpass NEXT_PUBLIC_APP_URL=http://localhost:5000 npx next dev -p 5000 -H localhost
 *   NEXT_PUBLIC_APP_URL=http://localhost:5000 NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-pgpass npm run seed
 *   npm run check:live
 *
 * It CHANGES demo data (rent change, advance, bed move, approvals, a self-delete)
 * — re-run `npm run seed` before running it again. Emulator only.
 */
import { readFileSync, readdirSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.LIVE_APP_URL || 'http://localhost:5000').replace(/\/$/, '');
const OUT = path.join(root, 'node_modules/.cache/pgpass-live');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST)) throw new Error('Emulator only.');
const db = getFirestore(getApps()[0] || initializeApp({ projectId: process.env.LIVE_PROJECT_ID || 'demo-pgpass' }));

const credFile = readdirSync(path.join(root, 'seed/output')).find((f) => f.startsWith('credentials-emulator'));
if (!credFile) throw new Error('Run `npm run seed` against the emulator first.');
const rows = readFileSync(path.join(root, 'seed/output', credFile), 'utf8').split('\n').map((l) => l.split('|').map((x) => x.trim()));
const who = (name, n = 0) => {
  const r = rows.filter((c) => c[1] === name && c[3]?.startsWith('`'))[n];
  if (!r) throw new Error(`no login for ${name}`);
  return { name, email: r[2], pw: r[3].replace(/`/g, '') };
};
const passes = rows.filter((c) => c[3]?.includes('/t/')).map((c) => ({ name: c[1], where: c[2], url: c[3], pin: c[4] }));

// ---- reporting
const results = [];
const problems = [];
let current = '';
async function check(name, fn) {
  current = name;
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`✔ ${name}`);
  } catch (e) {
    const err = String(e?.message || e).split('\n')[0].slice(0, 300);
    results.push({ name, ok: false, err });
    console.log(`✖ ${name} — ${err}`);
  }
}
function watch(page, role) {
  page.on('response', (r) => {
    if (r.status() >= 500 && r.url().includes('/api/')) problems.push(`[${role}] ${r.status()} ${r.request().method()} ${r.url().replace(BASE, '')} (during: ${current})`);
  });
  page.on('pageerror', (e) => problems.push(`[${role}] page crash: ${String(e.message).slice(0, 200)} (during: ${current})`));
}
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 80)}.png`) }).catch(() => {});
async function noErrorScreen(page, label) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(1500);
  const text = await page.locator('body').innerText();
  for (const bad of ["Couldn't load", 'Couldn’t load', 'Something went wrong', 'Application error', 'This page could not be found', 'Unhandled Runtime Error']) {
    if (text.includes(bad)) {
      await shot(page, `ERR-${label}`);
      throw new Error(`"${bad}" on ${page.url().replace(BASE, '')}`);
    }
  }
}
async function mainText(page, re, timeout = 20000) {
  const end = Date.now() + timeout;
  let t = '';
  while (Date.now() < end) {
    t = await page.locator('main').innerText().catch(() => '');
    if (re.test(t)) return t;
    await page.waitForTimeout(500);
  }
  throw new Error(`text ${re} not found: ${t.replace(/\s+/g, ' ').slice(0, 250)}`);
}
const toast = (page, re, timeout = 15000) => page.getByRole('status').filter({ hasText: re }).first().waitFor({ timeout });
const resetLimits = async () => {
  const s = await db.collection('rate_limits').get();
  await Promise.all(s.docs.map((d) => d.ref.delete()));
};
async function signIn(page, c, { expectFail = false } = {}) {
  await resetLimits();
  await page.goto(`${BASE}/login`);
  await page.getByLabel(/^email address/i).fill(c.email);
  await page.getByLabel(/^password/i).fill(c.pw);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  if (expectFail) return;
  const takeover = page.getByRole('button', { name: /log in here/i });
  for (let i = 0; i < 60; i++) {
    if (await takeover.isVisible().catch(() => false)) await takeover.click();
    if (!page.url().includes('/login')) return;
    await page.waitForTimeout(500);
  }
  await shot(page, `login-${c.name}`);
  throw new Error(`still on /login after signing in as ${c.name}`);
}
async function adminSignIn(page, c) {
  await resetLimits();
  await page.goto(`${BASE}/admin`);
  await page.getByRole('textbox', { name: 'Admin Email Address' }).fill(c.email);
  await page.getByRole('textbox', { name: 'Admin Password' }).fill(c.pw);
  await page.getByRole('button', { name: 'Sign In to Admin Console' }).click();
}

const browser = await chromium.launch({ channel: 'chrome' });
const ctx = async (role) => {
  const c = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await c.newPage();
  p.setDefaultTimeout(20000);
  watch(p, role);
  return { c, p };
};
const bedButton = (p, re) => p.getByRole('region', { name: 'Bed inventory' }).getByRole('button', { name: re }).first();

// ===================== Owner with 3 PGs (Pro)
{
  const { c, p } = await ctx('owner');
  await check('Owner signs in → Home', async () => {
    await signIn(p, who('Mahesh Gowda'));
    await p.waitForURL(/dashboard/);
    await p.getByText('Mahesh Gowda').first().waitFor();
    await noErrorScreen(p, 'owner-home');
  });
  for (const pg of ['/dashboard', '/beds', '/tenants', '/requests', '/guests', '/analytics', '/reports', '/expenses', '/utilities', '/maintenance', '/inventory', '/tasks', '/visitors', '/notices', '/staff', '/billing', '/settings', '/profile', '/support', '/notifications']) {
    await check(`Owner page ${pg}`, async () => {
      await p.goto(`${BASE}${pg}`);
      await noErrorScreen(p, `owner${pg}`);
    });
  }
  await check('Billing shows the Pro plan ending soon', async () => {
    await p.goto(`${BASE}/billing`);
    await mainText(p, /Your Pro plan ends on/);
  });
  await check('110-bed PG: all beds and 96 residents shown live', async () => {
    await p.goto(`${BASE}/beds`);
    await p.getByRole('button', { name: 'Select property' }).first().click();
    await p.getByRole('option', { name: /Whitefield Tech Park Residency/ }).first().click();
    const t = await mainText(p, /110 beds/);
    assert(/96\s*\/\s*110/.test(t), 'occupancy tile is not 96/110');
    assert(!/Showing the first/.test(t), 'list was capped');
    await p.goto(`${BASE}/tenants`);
    await mainText(p, /96 living here/);
    await p.getByRole('button', { name: 'Select property' }).first().click();
    await p.getByRole('option', { name: /Sri Venkateshwara Gents PG/ }).first().click();
    await p.waitForTimeout(2000);
  });
  await check('Change rent from next month', async () => {
    await p.goto(`${BASE}/beds`);
    await bedButton(p, /^Bed 101-A, Arjun Reddy/).click();
    await p.getByRole('dialog').filter({ hasText: 'Arjun Reddy' }).first().getByRole('button', { name: 'Change rent' }).click();
    const sheet = p.getByRole('dialog', { name: 'Change rent' });
    await sheet.getByRole('textbox', { name: /New monthly rent/ }).fill('9900');
    await sheet.getByRole('button', { name: 'Save new rent' }).click();
    await toast(p, /rent is ₹9,900 from/);
    await p.keyboard.press('Escape');
  });
  await check('Advance rent (2 months)', async () => {
    await p.goto(`${BASE}/beds`);
    await bedButton(p, /^Bed 103-A, Venkatesh Murthy/).click();
    await p.getByRole('dialog').filter({ hasText: 'Venkatesh Murthy' }).first().getByRole('button', { name: 'Advance rent' }).click();
    const sheet = p.getByRole('dialog', { name: 'Advance rent' });
    await sheet.getByRole('button', { name: /Months paid/ }).click();
    await p.getByRole('option', { name: '2 months', exact: true }).click();
    await sheet.getByRole('button', { name: 'Record payment' }).click();
    await toast(p, /Recorded ₹.*receipts REC-/);
    await p.keyboard.press('Escape');
  });
  await check('Move a resident to another bed', async () => {
    await p.goto(`${BASE}/beds`);
    await bedButton(p, /^Bed 103-B, Abhishek Patil/).click();
    await p.getByRole('dialog').filter({ hasText: 'Abhishek Patil' }).first().getByRole('button', { name: 'Move bed' }).click();
    const sheet = p.getByRole('dialog', { name: 'Move to another bed' });
    await sheet.getByRole('button', { name: /New bed|Pick a vacant bed/ }).click();
    await p.getByRole('option').first().click();
    await sheet.getByRole('button', { name: 'Move resident' }).click();
    await toast(p, /Abhishek Patil moved to Room/);
  });
  await check('House-rules status per resident in the bed drawer', async () => {
    await p.goto(`${BASE}/beds`);
    await bedButton(p, /^Bed 102-B, Karthik Nair/).click();
    await p.getByRole('dialog').filter({ hasText: 'Karthik Nair' }).first().getByText(/older version · new one pending/).waitFor();
    await p.keyboard.press('Escape');
  });
  await check('Accept a join request', async () => {
    await p.goto(`${BASE}/requests`);
    await p.getByText('Tejas Deshmukh').first().click();
    await p.getByRole('button', { name: /^Accept/ }).first().click();
    await p.waitForTimeout(2000);
    await noErrorScreen(p, 'owner-requests');
  });
  await check('House rules v2 → saving makes v3', async () => {
    await p.goto(`${BASE}/settings#house-rules`);
    await p.getByText(/^Version 2/).waitFor();
    await p.getByRole('textbox', { name: 'New rule' }).fill('Cycles to be parked inside the compound.');
    await p.getByRole('button', { name: 'Add rule' }).click();
    await p.getByRole('button', { name: 'Save changes' }).click();
    await toast(p, /version 3/);
  });
  await check('Mess menu editor shows the saved menu', async () => {
    await p.goto(`${BASE}/notices`);
    await p.getByRole('button', { name: 'Mon', exact: true }).click();
    assert(/Rice, dal/.test(await p.getByRole('textbox', { name: 'Lunch' }).inputValue()), 'Monday lunch missing');
  });
  await check('Removed (soft-deleted) expense is hidden', async () => {
    await p.goto(`${BASE}/expenses`);
    await p.waitForTimeout(2500);
    assert(!/Duplicate entry/.test(await p.locator('main').innerText()), 'removed expense visible');
  });
  await c.close();
}

// ===================== Owners in other states
for (const [name, test] of [
  ['Kavya Hegde', async (p) => (await p.goto(`${BASE}/settings`), p.getByText(/You asked to close this account/).waitFor())],
  ['Vikram Malhotra', async (p) => (await p.goto(`${BASE}/billing`), mainText(p, /Free/))],
  ['Anitha Krishnan', async (p) => (await p.goto(`${BASE}/billing`), mainText(p, /ended/i))],
  ['Faizan Qureshi', async (p) => (await p.goto(`${BASE}/billing`), mainText(p, /not approved/i))],
  ['Padmavathi Rao', async (p) => (await p.goto(`${BASE}/billing`), mainText(p, /waiting for approval/i))],
  ['Sourav Banerjee', async (p) => {
    for (const pg of ['/dashboard', '/beds', '/tenants', '/notices', '/settings']) {
      await p.goto(`${BASE}${pg}`);
      await noErrorScreen(p, `new-owner${pg}`);
    }
  }],
]) {
  const { c, p } = await ctx(`owner-${name}`);
  await check(`Owner ${name}: plan / account state shown`, async () => {
    await signIn(p, who(name));
    await test(p);
  });
  await c.close();
}
for (const [name, label] of [['Deepak Sharma', 'suspended owner'], ['Prakash R', 'suspended warden'], ['Murugan S', 'warden, staff access off']]) {
  const { c, p } = await ctx(label);
  await check(`${name} (${label}) cannot sign in`, async () => {
    await signIn(p, who(name), { expectFail: true });
    await p.waitForTimeout(5000);
    assert(p.url().includes('/login'), `${name} got in`);
  });
  await c.close();
}
{
  const { c, p } = await ctx('warden');
  await check('Warden signs in; permitted pages load', async () => {
    await signIn(p, who('Basavaraj K'));
    for (const pg of ['/dashboard', '/beds', '/maintenance', '/guests', '/analytics']) {
      await p.goto(`${BASE}${pg}`);
      await noErrorScreen(p, `warden${pg}`);
    }
  });
  await c.close();
}

// ===================== Residents
{
  const { c, p } = await ctx('resident');
  await check('Resident: stay page with rules, menu and notices', async () => {
    await signIn(p, who('Arjun Reddy'));
    await p.waitForURL(/resident/);
    await p.getByRole('link', { name: /Sri Venkateshwara/ }).first().click();
    await p.waitForURL(/resident\/tenancy/);
    await noErrorScreen(p, 'resident-stay');
    const t = await p.locator('main').innerText();
    assert(/House rules/.test(t) && /(Today's menu|Menu ·)/.test(t) && /Latest Notices/.test(t), 'stay page sections missing');
  });
  for (const pg of ['/resident/home', '/resident/discover', '/resident/requests', '/resident/notifications']) {
    await check(`Resident page ${pg}`, async () => {
      await p.goto(`${BASE}${pg}`);
      await noErrorScreen(p, `resident${pg}`);
    });
  }
  await c.close();
}
{
  const { c, p } = await ctx('resident-rules');
  await check('Resident re-accepts updated house rules', async () => {
    await signIn(p, who('Karthik Nair'));
    await p.waitForURL(/resident/);
    await p.getByRole('link', { name: /Sri Venkateshwara/ }).first().click();
    await p.getByRole('heading', { name: 'House rules were updated' }).waitFor();
    await p.getByRole('checkbox', { name: /I have read and accept/ }).check();
    await p.getByRole('button', { name: 'Accept house rules' }).click();
    await toast(p, /house rules accepted/);
  });
  await c.close();
}
await check('Two "Priya Sharma" accounts with the same password see only their own PG', async () => {
  const a = who('Priya Sharma', 0);
  const b = who('Priya Sharma', 1);
  assert(a.pw === b.pw && a.email !== b.email, 'twin accounts not set up');
  const texts = [];
  for (const acc of [a, b]) {
    const { c, p } = await ctx('priya');
    await signIn(p, acc);
    await p.waitForURL(/resident/);
    await p.waitForTimeout(2500);
    texts.push(await p.locator('main').innerText());
    await c.close();
  }
  assert(/Padmavathi Ladies Hostel/.test(texts[0]) && !/Hegde Girls PG/.test(texts[0]), 'Priya #1 sees the wrong PG');
  assert(/Hegde Girls PG/.test(texts[1]) && !/Padmavathi Ladies Hostel/.test(texts[1]), 'Priya #2 sees the wrong PG');
});
{
  const { c, p } = await ctx('resident-moving');
  await check('Resident moving PGs: current stay + next-month stay', async () => {
    await signIn(p, who('Harini Prakash'));
    await p.waitForURL(/resident/);
    await mainText(p, /Hegde Co-Living BTM[\s\S]*Sri Venkateshwara|Sri Venkateshwara[\s\S]*Hegde Co-Living BTM/);
  });
  await c.close();
}
{
  const { c, p } = await ctx('resident-deleted');
  await check('Deleted account gets a clear message', async () => {
    await signIn(p, who('Rahul Pillai'), { expectFail: true });
    await p.getByText(/deleted or turned off/).waitFor({ timeout: 15000 });
  });
  await c.close();
}
{
  const { c, p } = await ctx('resident-join');
  await check('Discover: suspended / hidden PGs absent; rules must be accepted to join', async () => {
    await signIn(p, who('Fatima Shaikh'));
    await p.goto(`${BASE}/resident/discover`);
    const t = await mainText(p, /Sri Venkateshwara Gents PG/);
    assert(!/Royal Stay PG/.test(t), 'suspended PG listed');
    assert(!/Hegde Girls PG/.test(t), 'admin-hidden PG listed');
    await p.getByText("Anitha's Homestay PG").first().click();
    const d = p.getByRole('dialog').first();
    await d.getByRole('heading', { name: 'House rules' }).waitFor();
    const join = d.getByRole('button', { name: 'Request to Join this PG' });
    assert(await join.isDisabled(), 'join enabled before accepting the rules');
    await d.getByRole('checkbox', { name: /I have read and accept/ }).check();
    await join.click();
    await toast(p, /Request sent/);
  });
  await check('Resident deletes own account → signed out', async () => {
    await p.goto(`${BASE}/resident/home`);
    await p.getByRole('button', { name: 'Delete my account' }).first().click();
    await p.getByLabel('Type DELETE to confirm').fill('DELETE');
    await p.getByRole('button', { name: 'Delete my account' }).last().click();
    await p.waitForURL(/login/, { timeout: 20000 });
  });
  await c.close();
}

// ===================== Pass (no account)
{
  const { c, p } = await ctx('pass');
  const unlock = async (x) => {
    await p.goto(x.url);
    await p.getByRole('textbox', { name: 'Digit 1' }).click();
    await p.keyboard.type(x.pin);
    await p.getByRole('button', { name: 'Unlock Resident Pass' }).click();
  };
  await check('Same name + same PIN passes open only their own bed', async () => {
    const amits = passes.filter((x) => x.name === 'Amit Kumar');
    assert(amits.length === 2 && amits[0].pin === amits[1].pin, 'pair missing');
    for (const a of amits) {
      await unlock(a);
      await p.getByRole('main').getByText(a.where.split('· ')[1].split('-')[0]).first().waitFor();
      await p.evaluate(() => localStorage.clear());
    }
  });
  await check('Pass page: accept house rules', async () => {
    await unlock(passes.find((x) => x.name === 'Venkatesh Murthy'));
    const main = p.getByRole('main');
    await main.getByRole('heading', { name: /Accept the house rules/ }).waitFor();
    await main.getByRole('checkbox', { name: /I have read and accept/ }).check();
    await main.getByRole('button', { name: 'Accept house rules' }).click();
    await toast(p, /house rules accepted/);
  });
  await c.close();
}

// ===================== Admins
{
  const { c, p } = await ctx('admin');
  await check('Super admin: every console page loads', async () => {
    await adminSignIn(p, who('Aditya Rao'));
    await p.getByRole('heading', { level: 1, name: /Welcome back/ }).waitFor({ timeout: 30000 });
    for (const pg of ['/admin', '/admin/pgs', '/admin/residents', '/admin/upgrades', '/admin/support', '/admin/logs', '/admin/admins']) {
      await p.goto(`${BASE}${pg}`);
      await noErrorScreen(p, `admin${pg.replace(/\//g, '-')}`);
    }
  });
  await check('Admin logs fold repeated browser errors (×N this hour)', async () => {
    await p.goto(`${BASE}/admin/logs`);
    await p.getByText(/×\d+ this hour/).first().waitFor();
  });
  await check('Admin approves a pending upgrade', async () => {
    await p.goto(`${BASE}/admin/upgrades`);
    const card = p.locator('.app-card', { hasText: 'Padmavathi Rao' }).filter({ hasText: 'Pro' }).first();
    await card.getByRole('button', { name: /Approve/ }).first().click();
    const confirm = p.getByRole('dialog').getByRole('button', { name: /^(Approve|Confirm|Yes)/ });
    if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.first().click();
    await p.waitForTimeout(2500);
    await noErrorScreen(p, 'admin-upgrades');
  });
  await c.close();
}
{
  const { c, p } = await ctx('admin-suspended');
  await check('Suspended admin is refused', async () => {
    await adminSignIn(p, who('Rohan Sinha'));
    await p.waitForTimeout(6000);
    assert(!/Welcome back/.test(await p.locator('body').innerText()), 'suspended admin reached the console');
  });
  await c.close();
}
await browser.close();

const failed = results.filter((r) => !r.ok);
const report = [`LIVE CHECK: ${results.length - failed.length}/${results.length} passed`, ...failed.map((f) => `FAIL ${f.name}: ${f.err}`), `Problems while browsing: ${problems.length}`, ...[...new Set(problems)]].join('\n');
writeFileSync(path.join(OUT, 'report.txt'), report);
console.log(`\n${report}\n(screens of failures: ${path.relative(root, OUT)})`);
process.exit(failed.length ? 1 : 0);
