import { test, expect } from '@playwright/test';
import { RESIDENT_ACCOUNT, signInViaForm } from './fixtures';

/**
 * Golden path — the RESIDENT APP shell (not the token portal). A resident signs
 * in with their account and navigates home → discover → notifications. The
 * seeded resident account has no linked tenancy yet, so home shows the
 * find-a-PG onboarding state (a real, valid state for a fresh resident).
 */
test.describe('Resident app', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('resident signs in and lands on the resident home', async ({ page }) => {
    await page.goto('/login');
    await signInViaForm(page, { email: RESIDENT_ACCOUNT.email });
    await page.waitForURL('**/resident/home');

    // Hero greeting + the discover entry point are present.
    await expect(page.getByText(/Hello,/i).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Discover PGs/i }).first()).toBeVisible();
    // Unlinked resident → onboarding prompt to find a PG.
    await expect(page.getByText(/No PG linked yet|Find and join a PG/i).first()).toBeVisible();
  });

  test('resident opens Discover and can search for PGs', async ({ page }) => {
    await page.goto('/login');
    await signInViaForm(page, { email: RESIDENT_ACCOUNT.email });
    await page.waitForURL('**/resident/home');

    await page.getByRole('link', { name: /Discover PGs/i }).first().click();
    await page.waitForURL('**/resident/discover');
    await expect(page.getByRole('heading', { name: /Find a/i })).toBeVisible();
    // The search box is present and usable.
    await expect(page.getByPlaceholder(/Search name or area/i)).toBeVisible();
  });

  test('resident notifications page renders', async ({ page }) => {
    await page.goto('/login');
    await signInViaForm(page, { email: RESIDENT_ACCOUNT.email });
    await page.waitForURL('**/resident/home');

    await page.goto('/resident/notifications');
    await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  });
});
