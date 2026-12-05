import { expect, test, type Page } from '@playwright/test';
import { AUTH, type Health, checkpoint, prepare, record, tap, waitForPage } from './kit';

/**
 * Phone-size pass (390×844): every bottom tab, every Quick Actions item and
 * every entry in the More menu, for all three panels. After each tap it also
 * checks the page isn't left scroll-locked and opens at the top.
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: false });

async function pageIsFree(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    // Widest card/row sticking out past the right edge (the page scrolls sideways).
    let culprit = '';
    if (document.documentElement.scrollWidth > vw + 1) {
      for (const el of Array.from(document.querySelectorAll('main *'))) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > vw + 1 && !(el.parentElement && el.parentElement.getBoundingClientRect().right > vw + 1)) {
          culprit = `${el.tagName.toLowerCase()} "${((el as HTMLElement).innerText || '').slice(0, 30).replace(/\n/g, ' ')}"`;
          break;
        }
      }
    }
    return {
      locked: document.body.style.position === 'fixed',
      y: Math.round(window.scrollY),
      overflow: document.documentElement.scrollWidth > vw + 1 ? document.documentElement.scrollWidth - vw : 0,
      culprit,
    };
  });
}

async function checkAfterNav(
  page: Page,
  health: Health,
  role: string,
  name: string,
  from: string,
  info: Parameters<typeof checkpoint>[2]['info']
) {
  await checkpoint(page, health, { role, kind: 'menu', name, from, info });
  const s = await pageIsFree(page);
  if (s.overflow > 0) {
    record({
      role,
      kind: 'menu',
      name: `${name} — fits the phone screen`,
      from,
      to: new URL(page.url()).pathname,
      status: 'fail',
      issues: [`page is ${s.overflow}px wider than the screen (scrolls sideways)${s.culprit ? ` — ${s.culprit}` : ''}`],
      ms: 0,
    });
  }
  if (s.locked || s.y > 4) {
    record({
      role,
      kind: 'menu',
      name: `${name} — page state`,
      from,
      to: new URL(page.url()).pathname,
      status: 'fail',
      issues: [s.locked ? 'page left scroll-locked after closing the menu' : `page opened scrolled to y=${s.y}, not the top`],
      ms: 0,
    });
  }
}

async function phonePanel(
  page: Page,
  health: Health,
  role: string,
  home: string,
  info: Parameters<typeof checkpoint>[2]['info'],
  opts: { center?: string; more?: boolean }
) {
  await page.goto(home);
  await waitForPage(page);
  const bar = page.getByRole('navigation', { name: 'Primary' });
  await expect(bar).toBeVisible();

  // 1. Bottom tabs.
  const tabs = (await bar.getByRole('link').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  for (const t of tabs) {
    const from = new URL(page.url()).pathname;
    await tap(page, bar.getByRole('link', { name: t, exact: true }).first());
    await page.waitForLoadState('domcontentloaded');
    await checkAfterNav(page, health, role, `tab → ${t}`, from, info);
  }

  // 2. Centre action sheet (Quick Actions).
  if (opts.center) {
    await page.goto(home);
    await waitForPage(page);
    await tap(page, bar.getByRole('button', { name: opts.center }));
    const sheet = page.getByRole('dialog', { name: opts.center });
    if (await sheet.isVisible().catch(() => false)) {
      const items = (await sheet.getByRole('link').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
      await page.keyboard.press('Escape');
      for (const item of items) {
        await page.goto(home);
        await waitForPage(page);
        await tap(page, bar.getByRole('button', { name: opts.center }));
        await tap(page, page.getByRole('dialog', { name: opts.center }).getByRole('link', { name: item, exact: true }).first());
        await page.waitForLoadState('domcontentloaded');
        await checkAfterNav(page, health, role, `${opts.center} → ${item}`, home, info);
      }
    } else {
      await checkAfterNav(page, health, role, `${opts.center} button`, home, info);
    }
  }

  // 3. More → Menu sheet: scroll inside it, then open every entry.
  if (opts.more) {
    await page.goto(home);
    await waitForPage(page);
    await tap(page, bar.getByRole('button', { name: 'More' }));
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu).toBeVisible();
    const before = await page.evaluate(() => window.scrollY);
    await menu.hover();
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => window.scrollY);
    record({
      role,
      kind: 'menu',
      name: 'scrolling inside the Menu sheet keeps the page still',
      from: home,
      to: home,
      status: after === before ? 'pass' : 'fail',
      issues: after === before ? [] : [`page behind the sheet scrolled ${before} → ${after}`],
      ms: 0,
    });
    const items = (await menu.getByRole('link').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
    await page.keyboard.press('Escape');
    for (const item of items) {
      await page.goto(home);
      await waitForPage(page);
      await tap(page, bar.getByRole('button', { name: 'More' }));
      await tap(page, page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: item, exact: true }).first());
      await page.waitForLoadState('domcontentloaded');
      await checkAfterNav(page, health, role, `More → ${item}`, home, info);
    }
  }
}

test.describe('owner on a phone', () => {
  test.use({ storageState: AUTH.owner });
  test('bottom tabs, Quick Actions and More menu', async ({ page }, info) => {
    const health = await prepare(page);
    await phonePanel(page, health, 'Owner · phone', '/dashboard', info, { center: 'Quick Actions', more: true });
  });
});

test.describe('resident on a phone', () => {
  test.use({ storageState: AUTH.resident });
  test('bottom tabs and the Find a PG button', async ({ page }, info) => {
    const health = await prepare(page);
    await phonePanel(page, health, 'Resident · phone', '/resident/home', info, { center: 'Find a PG' });
  });
});

test.describe('admin on a phone', () => {
  test.use({ storageState: AUTH.admin });
  test('bottom tabs, Quick Actions and More menu', async ({ page }, info) => {
    const health = await prepare(page);
    await phonePanel(page, health, 'Admin · phone', '/admin', info, { center: 'Quick Actions', more: true });
  });
});
