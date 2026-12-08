import { expect, test } from '@playwright/test';
import { OWNER_STATE, PORTAL_PIN, PORTAL_TOKEN } from './fixtures';

/**
 * House rules (8 Dec 2026): the owner publishes the PG's rules & timings; a
 * resident accepts them on their pass page. Runs last (zzz-): publishing rules
 * makes later join requests require acceptance.
 */
test.describe('house rules', () => {
  test.describe.configure({ mode: 'serial' });

  test('owner publishes house rules with timings, a default rule unticked and their own rule', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: OWNER_STATE });
    const page = await ctx.newPage();
    await page.goto('/settings#house-rules');
    await expect(page.getByRole('heading', { name: 'House rules & timings' })).toBeVisible();
    await page.getByLabel('Main gate closes at').fill('23:00');
    await page.getByRole('checkbox', { name: 'Pets are not allowed.' }).check();
    await page.getByRole('textbox', { name: 'New rule' }).fill('Laundry machines can be used 7 am – 9 pm');
    await page.getByRole('button', { name: 'Add rule' }).click();
    await page.getByRole('button', { name: 'Publish house rules' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'House rules saved' })).toBeVisible();
    await expect(page.getByText(/^Version 1/)).toBeVisible();
    await ctx.close();
  });

  test('resident reads and accepts them on their pass page', async ({ page }) => {
    await page.goto(`/t/${PORTAL_TOKEN}`);
    await page.getByRole('textbox', { name: 'Digit 1' }).click();
    await page.keyboard.type(PORTAL_PIN);
    await page.getByRole('button', { name: 'Unlock Resident Pass' }).click();

    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: 'Accept the house rules' })).toBeVisible();
    await expect(main.getByText('The main gate closes at 11:00 pm.')).toBeVisible();
    await expect(main.getByText('Laundry machines can be used 7 am – 9 pm')).toBeVisible();
    const accept = main.getByRole('button', { name: 'Accept house rules' });
    await expect(accept).toBeDisabled();
    await main.getByRole('checkbox', { name: /I have read and accept/ }).check();
    await accept.click();
    await expect(page.getByRole('status').filter({ hasText: 'house rules accepted' })).toBeVisible();
    await expect(main.getByText(/Accepted on /)).toBeVisible();
  });
});
