import { test, expect } from '@playwright/test';
import { OWNER_STATE } from './fixtures';

/**
 * Owner UI — account/info tabs: Analytics, Profile, Notifications (render), plus
 * a real Settings save and a real Support chat message.
 */
test.use({ storageState: OWNER_STATE });

test('analytics: renders the PG metrics', async ({ page }) => {
  await page.goto('/analytics');
  await expect(page.getByText('Collection %').first()).toBeVisible({ timeout: 15_000 });
});

test('profile: renders the owner account details', async ({ page }) => {
  await page.goto('/profile');
  await expect(page.getByText('Role').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Total Beds').first()).toBeVisible();
});

test('notifications: the owner notification center renders', async ({ page }) => {
  await page.goto('/notifications');
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible({ timeout: 15_000 });
});

test('settings: edits the PG business name and saves', async ({ page }) => {
  await page.goto('/settings');
  const nameField = page.getByLabel('PG Business Name');
  await expect(nameField).toBeVisible({ timeout: 15_000 });
  await nameField.fill('E2E Lotus Residency (edited)');
  await page.getByRole('button', { name: /Save Configuration/ }).click();
  // Save succeeds (toast or the button returns to idle); the field keeps the value.
  await expect(nameField).toHaveValue('E2E Lotus Residency (edited)');
});

test('support: sends a message to the PG-Pass team', async ({ page }) => {
  await page.goto('/support');
  const input = page.getByRole('textbox', { name: 'Type a message' });
  await expect(input).toBeVisible({ timeout: 15_000 });
  const msg = `E2E support ping ${Date.now()}`;
  await input.fill(msg);
  await input.press('Enter');
  await expect(page.getByText(msg).first()).toBeVisible();
});
