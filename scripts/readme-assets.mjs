#!/usr/bin/env node
/**
 * Regenerates the README images from the LIVE app (docs/readme/*):
 *   - fresh screenshots of every panel (owner, resident, pass, admin; desktop + phone),
 *   - hero.svg           animated banner (pure SVG/CSS — GitHub renders it),
 *   - tour-desktop.svg   crossfading product tour in a browser frame (screens embedded),
 *   - tour-phone.svg     crossfading phone tour in a device frame.
 *
 * Needs the local stack with the demo seed (see seed/README.md):
 *   firebase emulators:start --only auth,firestore --project demo-pgpass
 *   NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-pgpass NEXT_PUBLIC_APP_URL=http://localhost:5000 npx next dev -p 5000 -H localhost
 *   NEXT_PUBLIC_APP_URL=http://localhost:5000 NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-pgpass npm run seed
 *   npm run readme:assets
 * Uses the system Chrome (no browser download).
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.README_APP_URL || 'http://localhost:5000').replace(/\/$/, '');
const OUT = path.join(root, 'docs/readme');
mkdirSync(OUT, { recursive: true });
process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
if (!/^(127\.0\.0\.1|localhost):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST)) throw new Error('Emulator only.');
const db = getFirestore(getApps()[0] || initializeApp({ projectId: process.env.README_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'demo-pgpass' }));

// ---- demo logins from the seed output
const credFile = readdirSync(path.join(root, 'seed/output')).find((f) => f.startsWith('credentials-emulator'));
if (!credFile) throw new Error('Run `npm run seed` first (seed/output/credentials-*.md not found).');
const md = readFileSync(path.join(root, 'seed/output', credFile), 'utf8');
const rows = md.split('\n').map((l) => l.split('|').map((x) => x.trim()));
const cred = (name) => {
  const r = rows.find((c) => c[1] === name && c[3]?.startsWith('`'));
  return { email: r[2], pw: r[3].replace(/`/g, '') };
};
const pass = (name) => {
  const r = rows.find((c) => c[1] === name && c[3]?.includes('/t/'));
  return { url: r[3], pin: r[4] };
};

const resetLimits = async () => {
  const s = await db.collection('rate_limits').get();
  await Promise.all(s.docs.map((d) => d.ref.delete()));
};
const settle = async (page, ms = 2500) => {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(ms);
};
async function signIn(page, who) {
  await resetLimits();
  await page.goto(`${BASE}/login`);
  await page.getByLabel(/^email address/i).fill(who.email);
  await page.getByLabel(/^password/i).fill(who.pw);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  for (let i = 0; i < 60 && page.url().includes('/login'); i++) {
    const t = page.getByRole('button', { name: /log in here/i });
    if (await t.isVisible().catch(() => false)) await t.click();
    await page.waitForTimeout(500);
  }
}
const shot = async (page, name) => {
  // Hide the Next.js dev-tools badge (dev server only) so screenshots look like production.
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' }).catch(() => {});
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 80 });
  console.log('  ✓', name);
};

const browser = await chromium.launch({ channel: 'chrome' });
const desktop = () => browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
const phone = () => browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true });

// ---------------- public
{
  const c = await desktop();
  const p = await c.newPage();
  await p.goto(BASE);
  await settle(p);
  await shot(p, 'landing');
  await c.close();
}
// ---------------- owner (desktop)
{
  const c = await desktop();
  const p = await c.newPage();
  await signIn(p, cred('Mahesh Gowda'));
  await settle(p, 4000);
  await shot(p, 'owner-home');
  await p.goto(`${BASE}/beds`);
  await settle(p, 4000);
  await shot(p, 'owner-beds');
  await p.goto(`${BASE}/tenants`);
  await settle(p, 3500);
  await shot(p, 'owner-residents');
  await p.goto(`${BASE}/analytics`);
  await settle(p, 3500);
  await shot(p, 'owner-analytics');
  await p.goto(`${BASE}/settings#house-rules`);
  await settle(p, 3000);
  await p.getByRole('heading', { name: 'House rules & timings' }).scrollIntoViewIfNeeded().catch(() => {});
  await p.waitForTimeout(800);
  await shot(p, 'owner-house-rules');
  await c.close();
}
// ---------------- owner (phone)
{
  const c = await phone();
  const p = await c.newPage();
  await signIn(p, cred('Mahesh Gowda'));
  await settle(p, 4000);
  await shot(p, 'phone-owner-home');
  await p.goto(`${BASE}/beds`);
  await settle(p, 4000);
  await shot(p, 'phone-owner-beds');
  await c.close();
}
// ---------------- resident app (phone)
{
  const c = await phone();
  const p = await c.newPage();
  await signIn(p, cred('Arjun Reddy'));
  await settle(p, 3000);
  await p.getByRole('link', { name: /Sri Venkateshwara/ }).first().click();
  await settle(p, 3500);
  await shot(p, 'phone-resident-stay');
  await p.goto(`${BASE}/resident/discover`);
  await settle(p, 3000);
  await shot(p, 'phone-resident-discover');
  await c.close();
}
// ---------------- pass (phone, no account)
{
  const c = await phone();
  const p = await c.newPage();
  const v = pass('Venkatesh Murthy');
  await p.goto(v.url);
  await p.getByRole('textbox', { name: 'Digit 1' }).click();
  await p.keyboard.type(v.pin);
  await p.getByRole('button', { name: 'Unlock Resident Pass' }).click();
  await settle(p, 3500);
  await shot(p, 'phone-pass');
  await c.close();
}
// ---------------- admin (desktop)
{
  const c = await desktop();
  const p = await c.newPage();
  await resetLimits();
  const a = cred('Aditya Rao');
  await p.goto(`${BASE}/admin`);
  await p.getByRole('textbox', { name: 'Admin Email Address' }).fill(a.email);
  await p.getByRole('textbox', { name: 'Admin Password' }).fill(a.pw);
  await p.getByRole('button', { name: 'Sign In to Admin Console' }).click();
  await p.getByRole('heading', { level: 1, name: /Welcome back/ }).waitFor({ timeout: 30000 });
  await settle(p, 3000);
  await shot(p, 'admin-home');
  await p.goto(`${BASE}/admin/pgs`);
  await settle(p, 3500);
  await shot(p, 'admin-pgs');
  await c.close();
}
await browser.close();

// ---------------- animated SVGs
const b64 = (name) => readFileSync(path.join(OUT, `${name}.jpg`)).toString('base64');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Crossfading slideshow: each slide visible for `hold` s, `fade` s crossfade. */
function slideshow({ slides, w, h, frame, hold = 3.2, fade = 0.8 }) {
  const n = slides.length;
  const total = n * hold;
  const pct = (t) => ((t / total) * 100).toFixed(3);
  const css = slides
    .map((_, i) => {
      const start = i * hold;
      return `.s${i}{animation:k${i} ${total}s infinite}@keyframes k${i}{0%{opacity:${i === 0 ? 1 : 0}}${pct(Math.max(0, start - fade))}%{opacity:${i === 0 ? 1 : 0}}${pct(start)}%{opacity:1}${pct(start + hold - fade)}%{opacity:1}${pct(start + hold)}%{opacity:${i === n - 1 ? 1 : 0}}100%{opacity:${i === n - 1 ? 0 : 0}}}`;
    })
    .join('\n');
  const caps = slides
    .map((s, i) => `<text class="s${i} cap" x="${frame.capX}" y="${frame.capY}" text-anchor="middle">${esc(s.caption)}</text>`)
    .join('');
  const imgs = slides
    .map((s, i) => `<image class="s${i}" href="data:image/jpeg;base64,${b64(s.name)}" x="${frame.x}" y="${frame.y}" width="${frame.iw}" height="${frame.ih}" preserveAspectRatio="xMidYMin slice" clip-path="url(#clip)"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="PGPass product tour">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F4EEFF"/><stop offset="1" stop-color="#E4DAFF"/></linearGradient>
<clipPath id="clip"><rect x="${frame.x}" y="${frame.y}" width="${frame.iw}" height="${frame.ih}" rx="${frame.r}"/></clipPath>
<filter id="sh" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="18" stdDeviation="18" flood-color="#5B2BD6" flood-opacity=".22"/></filter>
</defs>
<style>
${css}
.cap{font:600 18px -apple-system,Segoe UI,Inter,Roboto,sans-serif;fill:#3B1F8C}
@media (prefers-reduced-motion: reduce){[class^=s]{animation:none!important}.s0{opacity:1}}
</style>
<rect width="${w}" height="${h}" rx="24" fill="url(#bg)"/>
${frame.chrome}
${imgs}
${caps}
</svg>`;
}

const D = { w: 1080, h: 760 };
const browserFrame = {
  x: 60, y: 92, iw: 960, ih: 600, r: 0, capX: 540, capY: 736,
  chrome: `<g filter="url(#sh)"><rect x="60" y="48" width="960" height="644" rx="16" fill="#fff"/></g>
<rect x="60" y="48" width="960" height="44" rx="16" fill="#F7F4FF"/><rect x="60" y="76" width="960" height="16" fill="#F7F4FF"/>
<circle cx="88" cy="70" r="6" fill="#FF6B6B"/><circle cx="108" cy="70" r="6" fill="#FFC14D"/><circle cx="128" cy="70" r="6" fill="#3DD68C"/>
<rect x="380" y="58" width="320" height="24" rx="12" fill="#ECE6FF"/><text x="540" y="75" text-anchor="middle" font-family="-apple-system,Segoe UI,sans-serif" font-size="12" fill="#6B5CA5">pgpass · your PG, in one place</text>`,
};
writeFileSync(
  path.join(OUT, 'tour-desktop.svg'),
  slideshow({
    ...D,
    frame: browserFrame,
    slides: [
      { name: 'owner-home', caption: 'Owner home — occupancy, dues, join requests and refunds at a glance' },
      { name: 'owner-beds', caption: 'Rooms & Beds — live bed grid, rent status, one-tap actions' },
      { name: 'owner-residents', caption: 'Residents — pass links, deposits and move-outs' },
      { name: 'owner-house-rules', caption: 'House rules & timings — residents accept before joining' },
      { name: 'admin-home', caption: 'Platform admin — every PG, plan and support chat' },
    ],
  })
);

const P = { w: 900, h: 760 };
const phoneShots = ['phone-owner-home', 'phone-resident-stay', 'phone-pass', 'phone-resident-discover'];
const phoneCaps = ['Owner on the go', 'Resident app — stay, rent, rules, menu', 'Resident pass — no app needed (PIN)', 'Find a PG and request to join'];
// Three phones; the middle one crossfades, the side ones are static.
const phoneSvg = (() => {
  const total = phoneShots.length * 3.2;
  const pct = (t) => ((t / total) * 100).toFixed(3);
  const css = phoneShots
    .map((_, i) => {
      const s = i * 3.2;
      return `.p${i}{animation:q${i} ${total}s infinite}@keyframes q${i}{0%{opacity:${i === 0 ? 1 : 0}}${pct(Math.max(0, s - 0.8))}%{opacity:${i === 0 ? 1 : 0}}${pct(s)}%{opacity:1}${pct(s + 2.4)}%{opacity:1}${pct(s + 3.2)}%{opacity:0}100%{opacity:0}}`;
    })
    .join('\n');
  const phone = (cx, w, h, inner, cls = '') => {
    const x = cx - w / 2;
    const y = 380 - h / 2;
    return `<g class="${cls}" filter="url(#sh)"><rect x="${x - 10}" y="${y - 10}" width="${w + 20}" height="${h + 20}" rx="44" fill="#1D1534"/></g>
<clipPath id="c${cx}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="34"/></clipPath>${inner(x, y, w, h, `c${cx}`)}
<rect x="${cx - 28}" y="${y - 7}" width="56" height="4" rx="2" fill="#3A2F55"/>`;
  };
  const img = (name, x, y, w, h, clip, cls = '') =>
    `<image class="${cls}" href="data:image/jpeg;base64,${b64(name)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMin slice" clip-path="url(#${clip})"/>`;
  const center = phone(450, 300, 650, (x, y, w, h, clip) => phoneShots.map((n, i) => img(n, x, y, w, h, clip, `p${i}`)).join(''));
  const left = phone(170, 230, 500, (x, y, w, h, clip) => img('phone-owner-beds', x, y, w, h, clip));
  const right = phone(730, 230, 500, (x, y, w, h, clip) => img('phone-resident-discover', x, y, w, h, clip));
  const caps = phoneCaps.map((c, i) => `<text class="p${i} cap" x="450" y="740" text-anchor="middle">${esc(c)}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${P.w} ${P.h}" width="${P.w}" height="${P.h}" role="img" aria-label="PGPass on phones">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F4EEFF"/><stop offset="1" stop-color="#E4DAFF"/></linearGradient>
<filter id="sh" x="-20%" y="-10%" width="140%" height="130%"><feDropShadow dx="0" dy="18" stdDeviation="16" flood-color="#5B2BD6" flood-opacity=".25"/></filter></defs>
<style>${css}.cap{font:600 18px -apple-system,Segoe UI,Inter,Roboto,sans-serif;fill:#3B1F8C}
@media (prefers-reduced-motion: reduce){[class^=p]{animation:none!important}.p0{opacity:1}}</style>
<rect width="${P.w}" height="${P.h}" rx="24" fill="url(#bg)"/>
<g opacity=".92">${left}${right}</g>${center}${caps}</svg>`;
})();
writeFileSync(path.join(OUT, 'tour-phone.svg'), phoneSvg);

// Animated hero banner (text + floating cards; no images).
writeFileSync(
  path.join(OUT, 'hero.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 360" width="1200" height="360" role="img" aria-label="PGPass — PG &amp; hostel management, made easy">
<defs>
<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6A2BEA"/><stop offset=".55" stop-color="#8B5CF6"/><stop offset="1" stop-color="#B794F6"/></linearGradient>
<linearGradient id="shine" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<clipPath id="r"><rect width="1200" height="360" rx="28"/></clipPath>
</defs>
<style>
.t{font:800 64px -apple-system,Segoe UI,Inter,Roboto,sans-serif;fill:#fff;letter-spacing:-1.5px;animation:up .9s ease-out both}
.s{font:500 24px -apple-system,Segoe UI,Inter,Roboto,sans-serif;fill:#EDE6FF;animation:up .9s .25s ease-out both}
.chip{font:600 15px -apple-system,Segoe UI,Inter,Roboto,sans-serif;fill:#4C1D95}
.c{animation:up .8s ease-out both}.c1{animation-delay:.45s}.c2{animation-delay:.6s}.c3{animation-delay:.75s}.c4{animation-delay:.9s}
.f1{animation:float 6s ease-in-out infinite}.f2{animation:float 7s ease-in-out infinite reverse}.f3{animation:float 8s ease-in-out infinite}
.sw{animation:sweep 5s ease-in-out infinite}
@keyframes up{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes float{0%,100%{transform:translateY(0)}50%{transform:translateY(-12px)}}
@keyframes sweep{0%{transform:translateX(-600px)}60%,100%{transform:translateX(1400px)}}
@media (prefers-reduced-motion: reduce){*{animation:none!important}}
</style>
<g clip-path="url(#r)">
<rect width="1200" height="360" fill="url(#g)"/>
<circle class="f1" cx="1040" cy="70" r="120" fill="#fff" opacity=".08"/>
<circle class="f2" cx="930" cy="330" r="90" fill="#fff" opacity=".07"/>
<circle class="f3" cx="160" cy="-20" r="110" fill="#fff" opacity=".06"/>
<rect class="sw" x="0" y="0" width="300" height="360" fill="url(#shine)" transform="skewX(-20)"/>
<text class="t" x="64" y="150">PGPass</text>
<text class="s" x="66" y="196">Run your PG or hostel from one place — rent, rooms, residents.</text>
<g class="c c1"><rect x="64" y="236" width="196" height="40" rx="20" fill="#fff"/><text class="chip" x="162" y="261" text-anchor="middle">₹0 direct UPI rent</text></g>
<g class="c c2"><rect x="272" y="236" width="196" height="40" rx="20" fill="#fff"/><text class="chip" x="370" y="261" text-anchor="middle">Live rooms &amp; beds</text></g>
<g class="c c3"><rect x="480" y="236" width="220" height="40" rx="20" fill="#fff"/><text class="chip" x="590" y="261" text-anchor="middle">Resident pass + PIN</text></g>
<g class="c c4"><rect x="712" y="236" width="210" height="40" rx="20" fill="#fff"/><text class="chip" x="817" y="261" text-anchor="middle">Mobile-first PWA</text></g>
</g>
</svg>`
);
console.log(`\nREADME assets written to docs/readme/ (${readdirSync(OUT).length} files)`);
process.exit(0);
