import { expect, test, type Page } from '@playwright/test';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { ADMIN, OWNER, PASSWORD, PROJECT_ID, TENANTS } from './fixtures';

/**
 * Golden path 6 — admin signs in through /admin → Overview stats, then the
 * separate PG directory (/admin/pgs), one PG's detail page
 * (/admin/pgs/[ownerId]) and platform-wide residents (/admin/residents).
 */

async function adminSignIn(page: Page, path = '/admin') {
  await page.goto(path);
  await expect(page.getByRole('heading', { name: 'PGPass Super Admin' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Admin Email Address' }).fill(ADMIN.email);
  await page.getByRole('textbox', { name: 'Admin Password' }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign In to Admin Console' }).click();
}

/** Stat tiles render "<value>\n<label>"; read the number right before the label. */
async function statValue(page: Page, label: string): Promise<number> {
  const text = await page.getByRole('main').innerText();
  const m = text.match(new RegExp(`([\\d,]+)\\s*${label}`));
  return m ? Number(m[1].replace(/,/g, '')) : NaN;
}

async function expectOverviewLoaded(page: Page) {
  await expect(page.getByRole('heading', { level: 1, name: /Welcome back/ })).toBeVisible();
  await expect.poll(() => statValue(page, 'Total PGs')).toBeGreaterThanOrEqual(1);
  await expect.poll(() => statValue(page, 'Total Beds')).toBeGreaterThanOrEqual(4);
  await expect.poll(() => statValue(page, 'Active Residents')).toBeGreaterThanOrEqual(2);
}

/** The directory lists owners by doc id (50/page); the e2e PG is on page 1 in dev data. */
async function openDirectory(page: Page) {
  await page.getByRole('navigation', { name: 'Admin navigation' }).getByRole('link', { name: 'PG Directory' }).click();
  await expect(page).toHaveURL(/\/admin\/pgs$/);
  const directory = page.getByRole('region', { name: 'PG directory' });
  await expect(directory.getByText(OWNER.pgName).first()).toBeVisible();
  return directory;
}

test('admin signs in via /admin, sees platform stats, and finds the seeded PG in the directory page', async ({ page }) => {
  await adminSignIn(page);
  await expectOverviewLoaded(page);
  // Returning-admin path (reload). The no-reload path is the R-A1 regression below.
  await page.reload();
  await expectOverviewLoaded(page);
  await openDirectory(page);
});

// Regression for R-A1 (fixed): signInWithEmailAndPassword fires onAuthStateChanged
// before POST /api/auth/session has set the cookie; the listener used to load
// admin data then → 401 → "Couldn't load platform telemetry". The shell now
// loads permissions (and pages their data) once, after the session exists.
test('admin console shows telemetry immediately after form sign-in (no reload)', async ({ page }) => {
  await adminSignIn(page);
  await expectOverviewLoaded(page);
  await expect(page.getByText("Couldn't load platform telemetry")).toHaveCount(0);
});

// Regression for R-A2 (fixed): an owner doc without pgName/name/phone — what
// setActiveSession() writes for a fresh sign-up that hasn't finished onboarding —
// used to crash the console as soon as the admin typed in "Search PG or owner".
test('admin directory search survives an owner without a PG profile', async ({ page }) => {
  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
  const app = initializeApp({ projectId: PROJECT_ID }, `e2e-bare-owner-${Date.now()}`);
  const bare = getFirestore(app).doc('owners/e2e-zz-bare-owner');
  await bare.set({ currentSessionId: 'e2e-bare' }); // what a fresh sign-up leaves behind
  try {
    // Deep link: signing in on /admin/pgs lands on the directory itself.
    await adminSignIn(page, '/admin/pgs');
    const directory = page.getByRole('region', { name: 'PG directory' });
    await directory.getByRole('searchbox', { name: 'Search PG or owner' }).fill('Lotus');
    await expect(directory.getByText(OWNER.pgName).first()).toBeVisible();
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    // The status chips filter too: the bare owner shows under "Setup pending".
    await directory.getByRole('searchbox', { name: 'Search PG or owner' }).fill('');
    await directory.getByRole('button', { name: /Setup pending/ }).click();
    await expect(directory.getByText(OWNER.pgName)).toHaveCount(0);
  } finally {
    await bare.delete();
    await deleteApp(app);
  }
});

test('admin opens one PG on its own page: profile, beds, residents, features and staff', async ({ page }) => {
  await adminSignIn(page);
  await expectOverviewLoaded(page);
  const directory = await openDirectory(page);
  await directory.getByRole('link', { name: new RegExp(OWNER.pgName) }).first().click();

  await expect(page).toHaveURL(new RegExp(`/admin/pgs/${OWNER.uid}$`));
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: OWNER.pgName })).toBeVisible();
  await expect(main.getByRole('region', { name: 'PG profile' })).toContainText(OWNER.name);
  await expect(main.getByText('Bed occupancy')).toBeVisible();
  const residents = main.getByRole('region', { name: 'Residents of this PG' });
  // The phone list and the desktop table both exist; check the one that's shown.
  await expect(residents.getByText(TENANTS['e2e-t-portal'].name).filter({ visible: true }).first()).toBeVisible();
  // Masked phones never show the last 4 digits (the resident portal PIN).
  await expect(residents).not.toContainText(TENANTS['e2e-t-portal'].phone.slice(-4));
  await expect(main.getByText('Feature access')).toBeVisible();
  await expect(main.getByText('Owner settings')).toBeVisible();
  await expect(main.getByText(/^Staff \(\d+\)$/)).toBeVisible();

  // Back to the directory.
  await page.getByRole('link', { name: 'Back to PG directory' }).click();
  await expect(page).toHaveURL(/\/admin\/pgs$/);
});

test('admin searches platform residents by exact phone and by name', async ({ page }) => {
  await adminSignIn(page, '/admin/residents');
  const search = page.getByRole('searchbox', { name: 'Search residents by name or mobile number' });
  await expect(search).toBeVisible();

  // Partial numbers are refused with a friendly hint (no API call needed).
  await search.fill('90000');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByText('Enter the full 10-digit mobile number to search by phone.')).toBeVisible();

  const kiran = TENANTS['e2e-t-rent'];
  await search.fill(kiran.phone);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const results = page.getByRole('region', { name: 'Residents', exact: true });
  await expect(results.getByText(kiran.name)).toBeVisible();
  await expect(results.getByText(OWNER.pgName).first()).toBeVisible();
  await expect(results).not.toContainText(kiran.phone);

  const divya = TENANTS['e2e-t-portal'];
  await search.fill(divya.name.split(' ')[0].toLowerCase());
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(results.getByText(divya.name)).toBeVisible();

  // Each row links to its PG's detail page.
  await results.getByRole('link', { name: `Open ${OWNER.pgName}` }).first().click();
  await expect(page).toHaveURL(new RegExp(`/admin/pgs/${OWNER.uid}$`));
});
