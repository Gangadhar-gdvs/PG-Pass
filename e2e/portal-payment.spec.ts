import { test, expect, type Page } from '@playwright/test';
import { PORTAL_PIN, PORTAL_TOKEN } from './fixtures';

/**
 * Golden path — resident submits a UPI payment claim from their pass link.
 * Extends the unlock coverage in resident-portal.spec with the full money flow:
 * unlock → "I have transferred rent" → enter UTR → submit → status flips to
 * Under Verification.
 *
 * Runs unauthenticated (the portal is token+PIN gated, no account needed).
 */
test.use({ storageState: { cookies: [], origins: [] } });

async function unlock(page: Page) {
  await page.goto(`/t/${PORTAL_TOKEN}`);
  await expect(page.getByRole('heading', { name: 'Resident Pass Verification' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Digit 1' }).click();
  await page.keyboard.type(PORTAL_PIN);
  await page.getByRole('button', { name: 'Unlock Resident Pass' }).click();
  await expect(page.getByRole('main')).toBeVisible();
}

test('resident submits a UTR payment claim and the status moves to Under Verification', async ({ page }) => {
  await unlock(page);
  const main = page.getByRole('main');

  // The rent is unpaid → the claim CTA is present.
  const claimCta = main.getByRole('button', { name: /I Have Transferred Rent/i });
  await expect(claimCta).toBeVisible();
  await claimCta.click();

  // Enter a 12-digit UTR and submit.
  await main.getByLabel(/12-digit UTR/i).fill('UTRE2E0000001');
  await main.getByRole('button', { name: /Confirm & Submit Reference/i }).click();

  // Success toast + the card now reflects verification-pending.
  await expect(page.getByText(/Payment claim submitted/i)).toBeVisible();
  await expect(main.getByText(/Under Verification|Payment Verification Pending/i).first()).toBeVisible();
});

test('a submitted claim survives a reload (persisted server-side as verify)', async ({ page }) => {
  await unlock(page);
  // Re-open after the claim above persisted it; the status is no longer plain "Due".
  const main = page.getByRole('main');
  await expect(main.getByText(/Under Verification|Payment Verification Pending/i).first()).toBeVisible();
});
