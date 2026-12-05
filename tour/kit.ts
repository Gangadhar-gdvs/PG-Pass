import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { TOUR_PASSWORD } from './data';
import { TOUR_OUT, TOUR_PROJECT_ID, resetRateLimits } from './seed';

/**
 * Shared toolkit for the app tour: a visible cursor, human-paced clicks and
 * typing, a page-health monitor (console errors, crashed pages, failing API
 * calls, error screens), a link auditor, and a step recorder that feeds
 * tour-results/summary.md.
 */

// ---------------------------------------------------------------------------
// Pace — `fast` (default, headless) or `human` (headed / --slow)
// ---------------------------------------------------------------------------
const PACE =
  process.env.TOUR_PACE === 'human'
    ? { steps: 22, hover: 260, key: 70, settle: 700 }
    : { steps: 8, hover: 60, key: 18, settle: 250 };

export const AUTH = {
  owner: path.join(TOUR_OUT, '.auth', 'owner.json'),
  resident: path.join(TOUR_OUT, '.auth', 'resident-arjun.json'),
  admin: path.join(TOUR_OUT, '.auth', 'admin.json'),
};

/** Draws a cursor dot that follows the real mouse, so videos and headed runs show every move and click. */
export async function installCursor(page: Page) {
  await page.addInitScript(() => {
    const mount = () => {
      if (document.getElementById('__tour_cursor')) return;
      const dot = document.createElement('div');
      dot.id = '__tour_cursor';
      Object.assign(dot.style, {
        position: 'fixed',
        left: '0px',
        top: '0px',
        width: '22px',
        height: '22px',
        marginLeft: '-11px',
        marginTop: '-11px',
        borderRadius: '50%',
        border: '2px solid #fff',
        background: 'rgba(124,58,237,0.55)',
        boxShadow: '0 0 0 2px rgba(124,58,237,0.6), 0 4px 14px rgba(0,0,0,0.35)',
        zIndex: '2147483647',
        pointerEvents: 'none',
        transition: 'transform 120ms ease, background 120ms ease',
        transform: 'scale(1)',
      } as Partial<CSSStyleDeclaration>);
      document.documentElement.appendChild(dot);
      window.addEventListener(
        'mousemove',
        (e) => {
          dot.style.left = `${e.clientX}px`;
          dot.style.top = `${e.clientY}px`;
        },
        true
      );
      window.addEventListener(
        'mousedown',
        () => {
          dot.style.transform = 'scale(0.7)';
          dot.style.background = 'rgba(16,185,129,0.75)';
        },
        true
      );
      window.addEventListener(
        'mouseup',
        () => {
          dot.style.transform = 'scale(1)';
          dot.style.background = 'rgba(124,58,237,0.55)';
        },
        true
      );
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
    else mount();
  });
}

/** Move the mouse to the element like a person would, pause, then click. */
export async function tap(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded().catch(() => {});
  const box = await target.boundingBox().catch(() => null);
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 18), { steps: PACE.steps });
    await page.waitForTimeout(PACE.hover);
  }
  await target.click();
}

/** Click into a field and type the value key by key. */
export async function typeInto(page: Page, field: Locator, value: string) {
  await tap(page, field);
  await field.fill('');
  await field.pressSequentially(value, { delay: PACE.key });
}

export const settle = (page: Page, ms = PACE.settle) => page.waitForTimeout(ms);

// ---------------------------------------------------------------------------
// Health monitor
// ---------------------------------------------------------------------------
const NOISE = [
  /Content[- ]Security[- ]Policy|Report Only|report-only/i,
  /Download the React DevTools/i,
  /You are using the Auth Emulator|running in emulator mode|Firestore.*emulator/i,
  /\[Fast Refresh\]|\[HMR\]|webpack-hmr|turbopack-hmr/i,
  /favicon\.ico/i,
  /net::ERR_ABORTED|NS_BINDING_ABORTED/i,
  /Failed to load resource: the server responded with a status of 4\d\d/i, // 4xx are tracked from responses instead
  /Listen\/channel|WebChannelConnection|transport errored/i, // Firestore long-poll reconnects
  /The above error occurred|React will try to recreate/i,
];

export interface Issue {
  kind: 'console' | 'pageerror' | 'api' | 'screen';
  severity: 'fail' | 'warn';
  text: string;
}

export class Health {
  private issues: Issue[] = [];
  constructor(private page: Page) {
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const text = m.text();
      if (NOISE.some((r) => r.test(text))) return;
      this.issues.push({ kind: 'console', severity: 'warn', text: text.slice(0, 300) });
    });
    page.on('pageerror', (e) =>
      this.issues.push({ kind: 'pageerror', severity: 'fail', text: `${e.name}: ${e.message}`.slice(0, 300) })
    );
    page.on('response', (r) => {
      const url = new URL(r.url());
      if (!url.pathname.startsWith('/api/')) return;
      const s = r.status();
      if (s >= 500) this.issues.push({ kind: 'api', severity: 'fail', text: `${r.request().method()} ${url.pathname} → ${s}` });
      else if (s >= 400 && s !== 401 && s !== 409)
        this.issues.push({ kind: 'api', severity: 'warn', text: `${r.request().method()} ${url.pathname} → ${s}` });
    });
  }
  take(): Issue[] {
    const out = this.issues;
    this.issues = [];
    return out;
  }
}

/** Text that only shows up when a page failed. */
const ERROR_SCREENS: Array<[RegExp, string]> = [
  [/^Something went wrong$/, 'error screen ("Something went wrong")'],
  [/^This page isn’t here$/, '404 page'],
  [/Couldn[’']t load|Could not load/, 'load-error card'],
];

export async function screenIssues(page: Page, { allow404 = false } = {}): Promise<Issue[]> {
  const issues: Issue[] = [];
  for (const [re, label] of ERROR_SCREENS) {
    if (allow404 && label === '404 page') continue;
    const n = await page
      .getByText(re)
      .filter({ visible: true })
      .count()
      .catch(() => 0);
    if (n > 0) {
      const sample = (
        await page
          .getByText(re)
          .filter({ visible: true })
          .first()
          .innerText()
          .catch(() => '')
      ).slice(0, 120);
      issues.push({ kind: 'screen', severity: 'fail', text: `${label}: ${sample}` });
    }
  }
  return issues;
}

/**
 * Wait until the page has finished loading data. Not `networkidle`: the app
 * keeps live Firestore connections open, so the network is never idle. Instead
 * wait for loading placeholders (skeletons / aria-busy) to clear, then a beat.
 */
export async function waitForPage(page: Page) {
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page.waitForTimeout(150);
  await page
    .waitForFunction(() => document.querySelectorAll('.animate-pulse, [aria-busy="true"]').length === 0, null, {
      timeout: 12_000,
      polling: 150,
    })
    .catch(() => {});
  await settle(page);
}

// ---------------------------------------------------------------------------
// Step recorder → tour-results/steps.jsonl (summary.md is built in teardown)
// ---------------------------------------------------------------------------
export interface Step {
  role: string;
  kind: 'page' | 'link' | 'flow' | 'menu';
  name: string;
  from?: string;
  to?: string;
  status: 'pass' | 'warn' | 'fail';
  issues: string[];
  screenshot?: string;
  ms: number;
}
const STEPS_FILE = path.join(TOUR_OUT, 'steps.jsonl');
let shotN = 0;
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);

export function record(step: Step) {
  mkdirSync(TOUR_OUT, { recursive: true });
  appendFileSync(STEPS_FILE, JSON.stringify(step) + '\n');
}

export async function snap(page: Page, role: string, name: string, info?: TestInfo) {
  const dir = path.join(TOUR_OUT, 'screens', role);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${String(++shotN).padStart(3, '0')}-${slug(name)}.png`);
  await page.screenshot({ path: file }).catch(() => {});
  if (info) await info.attach(name, { path: file, contentType: 'image/png' }).catch(() => {});
  return path.relative(TOUR_OUT, file);
}

/**
 * Check the current page: wait for it to load, look for error screens, collect
 * console/API problems since the last check, screenshot it, record the step.
 * Returns the problems (soft — the tour carries on).
 */
export async function checkpoint(
  page: Page,
  health: Health,
  s: { role: string; kind: Step['kind']; name: string; from?: string; info?: TestInfo; allow404?: boolean; started?: number }
) {
  const t0 = s.started ?? Date.now();
  await waitForPage(page);
  const issues = [...(await screenIssues(page, { allow404: s.allow404 })), ...health.take()];
  const shot = await snap(page, s.role, s.name, s.info);
  const status: Step['status'] = issues.some((i) => i.severity === 'fail') ? 'fail' : issues.length ? 'warn' : 'pass';
  const to = new URL(page.url()).pathname + new URL(page.url()).search;
  record({
    role: s.role,
    kind: s.kind,
    name: s.name,
    from: s.from,
    to,
    status,
    issues: issues.map((i) => `[${i.kind}] ${i.text}`),
    screenshot: shot,
    ms: Date.now() - t0,
  });
  expect
    .soft(
      issues.filter((i) => i.severity === 'fail'),
      `${s.role} · ${s.name}`
    )
    .toEqual([]);
  return issues;
}

/** Run a named flow as a Playwright step; any failure is recorded and the tour continues. */
export async function flow(page: Page, health: Health, role: string, name: string, info: TestInfo, body: () => Promise<void>) {
  const t0 = Date.now();
  await test.step(name, async () => {
    try {
      await body();
      await checkpoint(page, health, { role, kind: 'flow', name, info, started: t0 });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message.split('\n')[0] : String(e);
      const shot = await snap(page, role, `FAILED ${name}`, info);
      record({
        role,
        kind: 'flow',
        name,
        to: safePath(page),
        status: 'fail',
        issues: [msg.slice(0, 400), ...health.take().map((i) => `[${i.kind}] ${i.text}`)],
        screenshot: shot,
        ms: Date.now() - t0,
      });
      expect.soft(msg, `${role} · ${name}`).toBe('(flow completed)');
    }
  });
}

const safePath = (page: Page) => {
  try {
    const u = new URL(page.url());
    return u.pathname + u.search;
  } catch {
    return page.url();
  }
};

// ---------------------------------------------------------------------------
// Link auditor — clicks every visible in-app link on each page in scope
// ---------------------------------------------------------------------------
export async function auditLinks(
  page: Page,
  health: Health,
  opts: {
    role: string;
    start: string[];
    scope: (pathname: string) => boolean;
    skip?: RegExp;
    maxLinks?: number;
    maxPages?: number;
    info: TestInfo;
    signedIn?: boolean;
  }
) {
  const clicked = new Set<string>();
  const queue = [...opts.start];
  const seenPages = new Set<string>(queue);
  const maxLinks = opts.maxLinks ?? 150;
  const maxPages = opts.maxPages ?? 40;
  let pages = 0;

  while (queue.length && pages < maxPages && clicked.size < maxLinks) {
    const source = queue.shift()!;
    pages++;
    await page.goto(source);
    await checkpoint(page, health, { role: opts.role, kind: 'page', name: `open ${source}`, info: opts.info });

    const hrefs = await collectLinks(page, opts.skip);
    for (const link of hrefs) {
      if (clicked.has(link.href) || clicked.size >= maxLinks) continue;
      clicked.add(link.href);
      const t0 = Date.now();
      const label = `${link.text || link.aria || link.href}`.replace(/\s+/g, ' ').trim().slice(0, 60);

      // New-tab links and file downloads: check the response instead of navigating.
      if (link.newTab || link.download || link.href.startsWith('/api/')) {
        const res = await page.request.get(link.href, { maxRedirects: 0 }).catch(() => null);
        const ok = !!res && res.status() < 400;
        record({
          role: opts.role,
          kind: 'link',
          name: `"${label}" (${link.newTab ? 'new tab' : 'download'})`,
          from: source,
          to: link.href,
          status: ok ? 'pass' : 'fail',
          issues: ok ? [] : [`HTTP ${res?.status() ?? 'no response'}`],
          ms: Date.now() - t0,
        });
        continue;
      }

      if (safePath(page) !== source) {
        await page.goto(source);
        await waitForPage(page);
      }
      const target = page
        .locator(`a[href="${cssEscape(link.rawHref)}"]`)
        .filter({ visible: true })
        .first();
      if (!(await target.count())) continue; // disappeared (re-render) — skip quietly
      try {
        await tap(page, target);
        await page
          .waitForURL((u) => u.pathname + u.search !== source || link.href === source, { timeout: 15_000 })
          .catch(() => {});
      } catch {
        // fall through to the checkpoint; it records what's on screen
      }
      const landed = safePath(page);
      const issues: string[] = [];
      if (opts.signedIn && /^\/(login|resident\/login)(\?|$)/.test(landed) && !/^\/(login|resident\/login)/.test(link.href)) {
        issues.push(`bounced to sign-in (${landed})`);
      }
      await checkpoint(page, health, {
        role: opts.role,
        kind: 'link',
        name: `"${label}"`,
        from: source,
        info: opts.info,
        started: t0,
      });
      if (issues.length) {
        record({
          role: opts.role,
          kind: 'link',
          name: `"${label}"`,
          from: source,
          to: landed,
          status: 'fail',
          issues,
          ms: Date.now() - t0,
        });
      }
      const landedPath = new URL(page.url()).pathname;
      if (opts.scope(landedPath) && !seenPages.has(landedPath) && seenPages.size < maxPages) {
        seenPages.add(landedPath);
        queue.push(landedPath);
      }
    }
  }
  return { pages, links: clicked.size };
}

interface FoundLink {
  href: string; // normalized path+search
  rawHref: string; // attribute as written (for re-locating)
  text: string;
  aria: string;
  newTab: boolean;
  download: boolean;
}

async function collectLinks(page: Page, skip?: RegExp): Promise<FoundLink[]> {
  const raw = await page.$$eval('a[href]', (els) =>
    els
      .filter((el) => {
        const r = (el as HTMLElement).getBoundingClientRect();
        const style = getComputedStyle(el as HTMLElement);
        return r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      })
      .map((el) => {
        const a = el as HTMLAnchorElement;
        return {
          rawHref: a.getAttribute('href') || '',
          abs: a.href,
          text: (a.innerText || '').trim(),
          aria: a.getAttribute('aria-label') || '',
          newTab: a.target === '_blank',
          download: a.hasAttribute('download'),
        };
      })
  );
  const origin = new URL(page.url()).origin;
  const out: FoundLink[] = [];
  const seen = new Set<string>();
  for (const l of raw) {
    if (!l.rawHref || l.rawHref.startsWith('#') || /^(mailto|tel|sms|whatsapp|javascript):/i.test(l.rawHref)) continue;
    let u: URL;
    try {
      u = new URL(l.abs);
    } catch {
      continue;
    }
    if (u.origin !== origin) continue; // external (wa.me, maps, …) — not part of the app
    const href = u.pathname + u.search;
    if (skip && skip.test(href)) continue;
    if (seen.has(href)) continue;
    seen.add(href);
    out.push({ href, rawHref: l.rawHref, text: l.text, aria: l.aria, newTab: l.newTab, download: l.download });
  }
  return out;
}

const cssEscape = (s: string) => s.replace(/["\\]/g, '\\$&');

// ---------------------------------------------------------------------------
// Sign-in helpers
// ---------------------------------------------------------------------------
export async function resetLoginLimits() {
  const app = initializeApp({ projectId: TOUR_PROJECT_ID }, `tour-rl-${Date.now()}`);
  try {
    await resetRateLimits(getFirestore(app));
  } finally {
    await deleteApp(app);
  }
}

/** Owner / staff / resident sign-in through /login (accepts the "log in here" takeover prompt). */
export async function signIn(page: Page, email: string, password = TOUR_PASSWORD) {
  await resetLoginLimits();
  await page.goto('/login');
  await typeInto(page, page.getByLabel(/^email address/i), email);
  await typeInto(page, page.getByLabel(/^password/i), password);
  await tap(page, page.getByRole('button', { name: /^sign in$/i }));
  const takeover = page.getByRole('button', { name: /log in here/i });
  await expect
    .poll(async () => (await takeover.isVisible().catch(() => false)) || !page.url().includes('/login'), { timeout: 45_000 })
    .toBe(true);
  if (await takeover.isVisible().catch(() => false)) await tap(page, takeover);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 45_000 });
}

export async function adminSignIn(page: Page, email: string, password = TOUR_PASSWORD) {
  await resetLoginLimits();
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'PGPass Super Admin' })).toBeVisible({ timeout: 45_000 });
  await typeInto(page, page.getByRole('textbox', { name: 'Admin Email Address' }), email);
  await typeInto(page, page.getByRole('textbox', { name: 'Admin Password' }), password);
  await tap(page, page.getByRole('button', { name: 'Sign In to Admin Console' }));
  await expect(page.getByRole('heading', { level: 1, name: /Welcome back/ })).toBeVisible({ timeout: 45_000 });
}

/** Hide the Next.js dev-mode badge — on phone widths it sits on top of the first bottom tab. */
export async function hideDevBadge(page: Page) {
  await page.addInitScript(() => {
    const s = document.createElement('style');
    s.textContent = 'nextjs-portal{display:none!important}';
    const add = () => document.head && document.head.appendChild(s);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add);
    else add();
  });
}

/** Everything a tour test needs on a fresh page. */
export async function prepare(page: Page) {
  await installCursor(page);
  await hideDevBadge(page);
  return new Health(page);
}
