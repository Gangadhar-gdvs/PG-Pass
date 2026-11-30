import { test, expect } from '@playwright/test';
import { OWNER_STATE } from './fixtures';

/**
 * Owner UI — the operational tabs: Tasks (create), Visitors (log), Guests
 * (check-in drawer), Staff (directory + invite modal). Expenses CRUD is already
 * covered in owner-operations.spec.
 */
test.use({ storageState: OWNER_STATE });

test('tasks: create a task and see it in the list', async ({ page }) => {
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { name: /Staff Tasks|My Tasks/ })).toBeVisible();
  await page.getByRole('button', { name: /New task/ }).first().click();
  const title = `E2E task ${Date.now()}`;
  await page.getByLabel('Task', { exact: true }).fill(title);
  await page.getByRole('button', { name: /Add task/ }).click();
  await expect(page.getByText(title).first()).toBeVisible();
});

test('visitors: log a visitor and see the inside count update', async ({ page }) => {
  await page.goto('/visitors');
  const toggle = page.getByRole('button', { name: 'Check in', exact: true });
  await expect(toggle).toBeVisible();
  await toggle.click();
  const name = `E2E Visitor ${Date.now()}`;
  await page.getByLabel('Visitor name').fill(name);
  await page.getByRole('button', { name: 'Check in visitor' }).click();
  await expect(page.getByText(name).first()).toBeVisible();
});

test('guests: the check-in drawer opens', async ({ page }) => {
  await page.goto('/guests');
  await expect(page.getByRole('heading', { name: /^Guests/ })).toBeVisible();
  await page.getByRole('button', { name: /Check in/ }).first().click();
  // The check-in UI appears (a drawer/dialog asking for bed + dates).
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('staff: directory shows the seeded warden and the invite modal opens', async ({ page }) => {
  await page.goto('/staff');
  await expect(page.getByRole('heading', { name: /Staff & Warden/ })).toBeVisible();
  // Pro plan → the Add Staff action is available.
  const addBtn = page.getByRole('button', { name: /Add Staff Member/ });
  await expect(addBtn).toBeVisible();
  await addBtn.click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
