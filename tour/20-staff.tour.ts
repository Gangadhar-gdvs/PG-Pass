import { expect, test } from '@playwright/test';
import { STAFF } from './data';
import { auditLinks, checkpoint, flow, prepare, signIn, tap } from './kit';

/** Warden (Manjunath K): sees only what the owner allowed; owner-only pages stay closed. */
test.use({ storageState: { cookies: [], origins: [] } });

const ROLE = 'Warden';

test('warden signs in, opens every allowed page and link, and is kept out of owner-only pages', async ({ page }, info) => {
  const health = await prepare(page);

  await flow(page, health, ROLE, `${STAFF.name} signs in`, info, async () => {
    await signIn(page, STAFF.email);
    await page.waitForURL('**/dashboard');
  });

  const nav = page.getByRole('navigation', { name: 'Owner' });
  const labels = (await nav.getByRole('link').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  await flow(page, health, ROLE, 'menu shows only the pages a warden may use', info, async () => {
    for (const hidden of ['Expenses', 'Utilities', 'Wardens & Staff', 'Subscription', 'Settings'])
      expect(labels).not.toContain(hidden);
    for (const shown of ['Home', 'Rooms & Beds', 'Residents', 'Maintenance']) expect(labels).toContain(shown);
  });

  for (const label of labels) {
    const t0 = Date.now();
    const from = new URL(page.url()).pathname;
    await tap(page, nav.getByRole('link', { name: label, exact: true }).first());
    await page.waitForURL((u) => u.pathname !== from || label === 'Home', { timeout: 30_000 }).catch(() => {});
    await checkpoint(page, health, { role: ROLE, kind: 'menu', name: `menu → ${label}`, from, info, started: t0 });
  }

  await auditLinks(page, health, {
    role: ROLE,
    start: ['/dashboard', '/beds', '/tenants', '/maintenance', '/tasks'],
    scope: (p) =>
      /^\/(dashboard|beds|tenants|requests|guests|maintenance|inventory|tasks|visitors|notices|notifications|profile)(\/|$)/.test(
        p
      ),
    skip: /logout|signout|\/admin|\/resident\//,
    maxLinks: 80,
    maxPages: 15,
    info,
    signedIn: true,
  });

  await flow(page, health, ROLE, 'owner-only pages refuse a warden', info, async () => {
    for (const p of ['/billing', '/settings', '/staff', '/utilities']) {
      await page.goto(p);
      await expect(page.getByText(/Owner access only|No access/i).first()).toBeVisible();
    }
  });
});
