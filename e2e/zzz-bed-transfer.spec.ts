import { expect, test } from '@playwright/test';
import { OWNER_STATE } from './fixtures';

test.use({ storageState: OWNER_STATE });

/**
 * Scale audit F1 (8 Dec 2026): the owner moves a resident to another bed in the
 * same stay. Runs last (zzz-) because it changes the seeded bed layout.
 */
test('owner moves a resident to a vacant bed from the bed drawer', async ({ page }) => {
  await page.goto('/beds');
  const inventory = page.getByRole('region', { name: 'Bed inventory' });
  await inventory.getByRole('button', { name: /^Bed 101-B, Divya Nair/ }).first().click();

  const bedDrawer = page.getByRole('dialog').filter({ hasText: 'Divya Nair' }).first();
  await bedDrawer.getByRole('button', { name: 'Move bed' }).click();

  const sheet = page.getByRole('dialog', { name: 'Move to another bed' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: /New bed|Pick a vacant bed/ }).click();
  const option = page.getByRole('option').first();
  const label = (await option.textContent()) || '';
  const [, room, bedLabel] = label.match(/Room (\S+) · Bed (\S+)/) || [];
  await option.click();
  // Rent is prefilled from the chosen bed.
  await expect(sheet.getByRole('textbox', { name: /Monthly rent/ })).not.toHaveValue('');
  await sheet.getByRole('button', { name: 'Move resident' }).click();

  await expect(page.getByRole('status').filter({ hasText: `Divya Nair moved to Room ${room} · Bed ${bedLabel}` })).toBeVisible();
  // Live grid: the old bed is free and the resident shows on the new one.
  await expect(inventory.getByRole('button', { name: /^Bed 101-B, vacant/ }).first()).toBeVisible();
  await expect(inventory.getByRole('button', { name: new RegExp(`^Bed ${bedLabel}, Divya Nair`) }).first()).toBeVisible();
});
