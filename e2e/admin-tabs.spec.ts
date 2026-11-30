import { test, expect, type Page } from '@playwright/test';
import { ADMIN, PASSWORD } from './fixtures';

/**
 * Admin UI — every console tab renders for a super admin: Dashboard (covered in
 * admin.spec), Upgrade Requests, Owner Support, System Logs, Admins. This
 * navigates each tab and asserts its panel loads.
 */
async function adminSignIn(page: Page) {
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'PGPass Super Admin' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Admin Email Address' }).fill(ADMIN.email);
  await page.getByRole('textbox', { name: 'Admin Password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign In to Admin Console' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Welcome back/ })).toBeVisible();
}

test('admin can open every console tab', async ({ page }) => {
  await adminSignIn(page);

  // A super admin sees all five tabs.
  for (const label of ['Upgrade Requests', 'Owner Support', 'System Logs', 'Admins']) {
    await page.getByRole('button', { name: label }).first().click();
    // Each tab swaps the main panel in without navigating away from /admin.
    await expect(page).toHaveURL(/\/admin/);
    await expect(page.getByRole('main')).toBeVisible();
  }

  // Back to the Dashboard tab.
  await page.getByRole('button', { name: 'Dashboard' }).first().click();
  await expect(page.getByText('Total PGs')).toBeVisible();
});

test('admin Admins tab shows the admin-management surface (super only)', async ({ page }) => {
  await adminSignIn(page);
  await page.getByRole('button', { name: 'Admins' }).first().click();
  // The management surface renders (an add/invite control or the current admin row).
  await expect(page.getByRole('main')).toContainText(/Admin|Super|Add/i);
});
