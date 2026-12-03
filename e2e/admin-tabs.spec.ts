import { test, expect, type Page } from '@playwright/test';
import { ADMIN, PASSWORD } from './fixtures';

/**
 * Admin UI — every console page is a real route under /admin and renders for a
 * super admin: Dashboard (covered in admin.spec), PG Directory, Residents,
 * Upgrade Requests, System Logs, Owner Support, Admins. Navigates each sidebar
 * link and asserts the URL + panel.
 */
async function adminSignIn(page: Page) {
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'PGPass Super Admin' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Admin Email Address' }).fill(ADMIN.email);
  await page.getByRole('textbox', { name: 'Admin Password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign In to Admin Console' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Welcome back/ })).toBeVisible();
}

const PAGES: Array<{ label: string; path: RegExp; marker: RegExp }> = [
  { label: 'PG Directory', path: /\/admin\/pgs$/, marker: /PG Directory/ },
  { label: 'Residents', path: /\/admin\/residents$/, marker: /All residents|No residents/ },
  { label: 'Upgrade Requests', path: /\/admin\/upgrades$/, marker: /UTR|upgrade requests/i },
  { label: 'System Logs', path: /\/admin\/logs$/, marker: /diagnostics|System Errors|Inspect/i },
  { label: 'Owner Support', path: /\/admin\/support$/, marker: /conversations with PG owners/i },
  { label: 'Admins', path: /\/admin\/admins$/, marker: /Admin|Super|Add/i },
];

test('admin can open every console page from the sidebar', async ({ page }) => {
  await adminSignIn(page);
  const nav = page.getByRole('navigation', { name: 'Admin navigation' });

  for (const p of PAGES) {
    await nav.getByRole('link', { name: p.label }).click();
    await expect(page).toHaveURL(p.path);
    await expect(nav.getByRole('link', { name: p.label })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('main')).toContainText(p.marker);
    await expect(page.getByText('No access to this page')).toHaveCount(0);
  }

  // Back to the Dashboard.
  await nav.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByText('Total PGs')).toBeVisible();
});

test('admin pages survive a hard reload on their own URL', async ({ page }) => {
  await adminSignIn(page);
  await page.goto('/admin/logs');
  await expect(page.getByRole('main')).toContainText(/diagnostics|System Errors|Inspect/i);
  await page.goto('/admin/residents');
  await expect(page.getByRole('searchbox', { name: 'Search residents by name or mobile number' })).toBeVisible();
});

test('admin Admins page shows the admin-management surface (super only)', async ({ page }) => {
  await adminSignIn(page);
  await page.getByRole('navigation', { name: 'Admin navigation' }).getByRole('link', { name: 'Admins' }).click();
  await expect(page).toHaveURL(/\/admin\/admins$/);
  // The management surface renders (an add/invite control or the current admin row).
  await expect(page.getByRole('main')).toContainText(/Admin|Super|Add/i);
});

test('phone bottom nav matches the owner panel: Dashboard first, (+) quick actions, More menu', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await adminSignIn(page);
  // The Next.js DEV indicator (bottom-left "N" badge, dev server only) sits on
  // top of the first bottom tab on a phone viewport and swallows the tap.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  const bottom = page.getByRole('navigation', { name: 'Primary' });
  // First tab is the Dashboard (not the centre button), active on the overview only.
  await expect(bottom.getByRole('link').first()).toHaveAccessibleName(/Dashboard/);
  await bottom.getByRole('link', { name: 'PGs' }).click();
  await expect(page).toHaveURL(/\/admin\/pgs$/);
  await expect(bottom.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current', 'page');
  // Centre (+) opens quick actions.
  await bottom.getByRole('button', { name: 'Quick Actions' }).click();
  await expect(page.getByRole('dialog', { name: 'Quick Actions' })).toBeVisible();
  await page.keyboard.press('Escape');
  // More opens the same Menu sheet as the owner panel.
  await bottom.getByRole('button', { name: 'More' }).click();
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('link', { name: 'Admins' }).click();
  await expect(page).toHaveURL(/\/admin\/admins$/);
});
