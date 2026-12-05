import { expect, test } from '@playwright/test';
import { PORTAL_STAY } from './data';
import { auditLinks, checkpoint, flow, prepare, resetLoginLimits, tap, typeInto } from './kit';

/** Signed-out visitor: landing, legal pages, sign-in screens, 404, and the no-account resident pass. */
test.use({ storageState: { cookies: [], origins: [] } });

test('public pages and every link on them', async ({ page }, info) => {
  const health = await prepare(page);
  const role = 'Public';

  await flow(page, health, role, 'first visit shows the landing page', info, async () => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'For PG Owners' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'For Residents' })).toBeVisible();
    // Scroll through the landing like a visitor reading it.
    for (let y = 0; y < 5; y++) {
      await page.mouse.wheel(0, 700);
      await page.waitForTimeout(250);
    }
  });

  await auditLinks(page, health, {
    role,
    start: ['/?home', '/privacy', '/terms', '/login', '/resident/login'],
    scope: (p) => ['/', '/privacy', '/terms', '/login', '/resident/login'].includes(p),
    maxPages: 8,
    info,
  });

  await flow(page, health, role, 'unknown address shows the 404 page with a way home', info, async () => {
    await page.goto('/this-page-does-not-exist');
    await expect(page.getByText('This page isn’t here')).toBeVisible();
    await tap(page, page.getByRole('link', { name: /home/i }).first());
    await page.waitForURL((u) => u.pathname === '/');
  });
});

test('resident pass: unlock with PIN, see dues, report a UPI payment', async ({ page }, info) => {
  const health = await prepare(page);
  const role = 'Resident pass (no account)';
  await resetLoginLimits();

  await flow(page, health, role, 'wrong PIN is refused', info, async () => {
    await page.goto(`/t/${PORTAL_STAY.token}`);
    await expect(page.getByRole('heading', { name: 'Resident Pass Verification' })).toBeVisible();
    await tap(page, page.getByRole('textbox', { name: 'Digit 1' }));
    await page.keyboard.type('0000', { delay: 120 });
    await tap(page, page.getByRole('button', { name: 'Unlock Resident Pass' }));
    await expect(page.locator('[role="alert"]:not(#__next-route-announcer__)')).toContainText(/incorrect/i);
  });

  await flow(page, health, role, `${PORTAL_STAY.name} unlocks the pass with the right PIN`, info, async () => {
    await page.reload();
    await tap(page, page.getByRole('textbox', { name: 'Digit 1' }));
    await page.keyboard.type(PORTAL_STAY.phone.slice(-4), { delay: 120 });
    await tap(page, page.getByRole('button', { name: 'Unlock Resident Pass' }));
    await expect(page.getByRole('heading', { name: 'Resident Pass Verification' })).toBeHidden();
    await expect(page.getByRole('main').getByText(PORTAL_STAY.name.split(' ')[0]).first()).toBeVisible();
  });

  await flow(page, health, role, 'reports a UPI payment with its UTR', info, async () => {
    const main = page.getByRole('main');
    await tap(page, main.getByRole('button', { name: /I Have Transferred Rent/i }));
    await typeInto(page, main.getByLabel(/12-digit UTR/i), '431298765104');
    await tap(page, main.getByRole('button', { name: /Confirm & Submit Reference/i }));
    await expect(page.getByText(/Payment claim submitted/i)).toBeVisible();
    await expect(main.getByText(/Under Verification|Payment Verification Pending/i).first()).toBeVisible();
  });

  await checkpoint(page, health, { role, kind: 'page', name: 'pass after the claim', info });
});
