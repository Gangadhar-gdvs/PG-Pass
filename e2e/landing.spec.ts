import { test, expect } from '@playwright/test';

/**
 * Golden path — the public LANDING page (app/page.tsx) and its first-visit vs
 * returning-visitor routing (driven by the `pgp_seen` cookie in proxy.ts).
 *
 * No auth; runs in a fresh context so the visited-cookie starts unset.
 */
test.describe('Landing page', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('first visit shows the marketing landing with owner + resident CTAs', async ({ page }) => {
    await page.goto('/');
    // Hero + the two audience sections render.
    await expect(page.getByRole('heading', { name: 'For PG Owners' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'For Residents' })).toBeVisible();
    // Primary CTA points at the login route.
    await expect(page.getByRole('link', { name: /^Get Started$/ }).first()).toBeVisible();
    await expect(page.locator('a[href="/login"]').first()).toBeVisible();
  });

  test('a returning visitor (pgp_seen cookie) is redirected straight to /login', async ({ page, context }) => {
    // Simulate "has visited before".
    await context.addCookies([
      { name: 'pgp_seen', value: '1', url: 'http://localhost:5000' },
    ]);
    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: /welcome back/i })).toBeVisible();
  });

  test('the Back-to-Home intent (/?home) shows the landing even for a returning visitor', async ({ page, context }) => {
    await context.addCookies([
      { name: 'pgp_seen', value: '1', url: 'http://localhost:5000' },
    ]);
    await page.goto('/?home');
    // Stays on the landing (not bounced to /login) because of the explicit intent.
    await expect(page).toHaveURL(/\/\?home$/);
    await expect(page.getByRole('heading', { name: 'For PG Owners' })).toBeVisible();
  });

  test('clicking a Get Started / Sign in CTA navigates to the owner login', async ({ page }) => {
    await page.goto('/?home');
    await page.locator('a[href="/login"]').first().click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { name: /welcome back/i })).toBeVisible();
  });
});
