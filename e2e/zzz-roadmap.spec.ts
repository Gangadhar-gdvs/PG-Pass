import { expect, test } from '@playwright/test';
import { OWNER_STATE } from './fixtures';

test.use({ storageState: OWNER_STATE });

/**
 * Roadmap features (8 Dec 2026): rent revision, advance rent, weekly mess menu.
 * Runs last (zzz-) because it changes the seeded resident's rent and bills.
 */
test('owner changes a resident’s rent from next month and records 2 months in advance', async ({ page }) => {
  await page.goto('/beds');
  const inventory = page.getByRole('region', { name: 'Bed inventory' });
  await inventory.getByRole('button', { name: /^Bed 101-A, Kiran Rao/ }).first().click();
  const bedDrawer = page.getByRole('dialog').filter({ hasText: 'Kiran Rao' }).first();

  await bedDrawer.getByRole('button', { name: 'Change rent' }).click();
  const change = page.getByRole('dialog', { name: 'Change rent' });
  await change.getByRole('textbox', { name: /New monthly rent/ }).fill('8500');
  await change.getByRole('textbox', { name: /Reason/ }).fill('Annual revision');
  await change.getByRole('button', { name: 'Save new rent' }).click();
  await expect(page.getByRole('status').filter({ hasText: /Kiran Rao's rent is ₹8,500 from/ })).toBeVisible();

  await bedDrawer.getByRole('button', { name: 'Advance rent' }).click();
  const advance = page.getByRole('dialog', { name: 'Advance rent' });
  await advance.getByRole('button', { name: /Months paid/ }).click();
  await page.getByRole('option', { name: '2 months', exact: true }).click();
  await advance.getByRole('textbox', { name: /UPI ref/ }).fill('Cash');
  await advance.getByRole('button', { name: 'Record payment' }).click();
  await expect(page.getByRole('status').filter({ hasText: /Recorded ₹.* receipts REC-/ })).toBeVisible();
});

test('owner saves the weekly mess menu', async ({ page }) => {
  await page.goto('/notices');
  await expect(page.getByRole('heading', { name: 'Weekly mess menu' })).toBeVisible();
  await page.getByRole('button', { name: 'Mon', exact: true }).click();
  await page.getByRole('textbox', { name: 'Lunch' }).fill('Rajma chawal, salad');
  await page.getByRole('button', { name: 'Save menu' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Mess menu saved' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Mon', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Lunch' })).toHaveValue('Rajma chawal, salad');
});
