import { test, expect } from '@playwright/test';
import { OWNER_STATE } from './fixtures';

/**
 * Owner UI — Inventory (assets) full CRUD + the Tenants directory render/search.
 * Resident ADD is already covered in owner-residents.spec; here we cover the
 * directory view, search, and the inventory create→edit→delete browser flow.
 */
test.use({ storageState: OWNER_STATE });

test('tenants directory renders the seeded resident and search filters it', async ({ page }) => {
  await page.goto('/tenants');
  await expect(page.getByRole('heading', { name: 'Resident Directory' })).toBeVisible();
  const search = page.getByRole('searchbox', { name: /Search residents/i });
  await expect(search).toBeVisible();

  // Seeded resident Divya Nair is listed (she may render in responsive
  // duplicates, so assert presence by count rather than a single element's
  // visibility).
  const divya = page.getByText('Divya Nair');
  await expect.poll(() => divya.count()).toBeGreaterThan(0);
  // A non-matching filter empties the list…
  await search.fill('zzz-no-match');
  await expect(divya).toHaveCount(0);
  // …and searching her name brings her back.
  await search.fill('Divya');
  await expect.poll(() => divya.count()).toBeGreaterThan(0);
});

test('inventory: add an item, edit it, then delete it', async ({ page }) => {
  await page.goto('/inventory');
  await expect(page.getByRole('heading', { name: /^Room/ })).toBeVisible();

  // CREATE — open the drawer (the header/empty-state "Add item" buttons), then
  // fill a common-area item and save (the drawer's own "Add item" button).
  await page.getByRole('button', { name: /^Add item$/ }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const name = `E2E Table ${Date.now()}`;
  await dialog.getByLabel('Item name').fill(name);
  await dialog.getByText('Common area', { exact: true }).click();
  await dialog.getByLabel('Quantity').fill('3');
  await dialog.getByRole('button', { name: 'Add item' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(name).first()).toBeVisible();

  // EDIT — reopen and change the quantity.
  await page.getByText(name).first().click();
  const editDialog = page.getByRole('dialog');
  await editDialog.getByLabel('Quantity').fill('5');
  await editDialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(editDialog).toBeHidden();

  // DELETE — reopen, remove, confirm.
  await page.getByText(name).first().click();
  const delDialog = page.getByRole('dialog');
  await delDialog.getByRole('button', { name: /Remove|Delete/i }).first().click();
  // Confirm in the confirmation dialog.
  await page.getByRole('button', { name: /Remove|Delete|Confirm/i }).last().click();
  await expect(page.getByText(name)).toHaveCount(0);
});
