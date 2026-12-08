import { expect, test } from '@playwright/test';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { TOUR_PROJECT_ID } from './seed';
import { ADMIN, OWNER, OWNER2, RESIDENTS, SUPPORT_ADMIN } from './data';
import { AUTH, auditLinks, checkpoint, flow, prepare, adminSignIn, tap, typeInto, waitForPage } from './kit';

/** Admin console: every page and link, then the main admin jobs. */
async function ownerPlan(uid: string) {
  const app = initializeApp({ projectId: TOUR_PROJECT_ID }, `tour-plan-${Date.now()}`);
  try {
    const d = (await getFirestore(app).doc(`owners/${uid}`).get()).data() || {};
    return { plan: d.plan, maxBeds: d.maxBeds };
  } finally {
    await deleteApp(app);
  }
}

test.use({ storageState: { cookies: [], origins: [] } });

const ROLE = 'Admin';

test('super admin: every console page, link and admin job', async ({ page }, info) => {
  const health = await prepare(page);

  await flow(page, health, ROLE, `${ADMIN.name} signs in (no "not an admin" flash)`, info, async () => {
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'PGPass Super Admin' })).toBeVisible();
    await adminSignIn(page, ADMIN.email);
    await expect(page.getByText('Not an admin account')).toHaveCount(0);
  });
  await page.context().storageState({ path: AUTH.admin, indexedDB: true });

  const nav = page.getByRole('navigation', { name: 'Admin navigation' });
  const labels = (await nav.getByRole('link').allInnerTexts()).map((t) => t.split('\n')[0].trim()).filter(Boolean);
  for (const label of labels) {
    const t0 = Date.now();
    const from = new URL(page.url()).pathname;
    await tap(page, nav.getByRole('link', { name: new RegExp(`^${label}`) }).first());
    await page.waitForURL((u) => u.pathname !== from || label === 'Dashboard', { timeout: 30_000 }).catch(() => {});
    await checkpoint(page, health, { role: ROLE, kind: 'menu', name: `menu → ${label}`, from, info, started: t0 });
  }

  await auditLinks(page, health, {
    role: ROLE,
    start: [
      '/admin',
      '/admin/pgs',
      `/admin/pgs/${OWNER.uid}`,
      '/admin/residents',
      '/admin/upgrades',
      '/admin/logs',
      '/admin/support',
      '/admin/admins',
    ],
    scope: (p) => p === '/admin' || p.startsWith('/admin/'),
    skip: /logout|signout|^\/(dashboard|beds|resident)/,
    maxLinks: 80,
    maxPages: 14,
    info,
    signedIn: true,
  });

  await flow(page, health, ROLE, 'PG directory shows each PG’s plan', info, async () => {
    await page.goto('/admin/pgs');
    const directory = page.getByRole('region', { name: 'PG directory' });
    await expect(directory.getByRole('link', { name: new RegExp(OWNER.pgName) })).toContainText('Growth plan');
    await expect(directory.getByRole('link', { name: new RegExp(OWNER2.pgName) })).toContainText('Free plan');
    await typeInto(page, directory.getByRole('searchbox', { name: 'Search PG or owner' }), 'free plan');
    await expect(directory.getByRole('link', { name: new RegExp(OWNER2.pgName) })).toBeVisible();
    await expect(directory.getByRole('link', { name: new RegExp(OWNER.pgName) })).toHaveCount(0);
    await directory.getByRole('searchbox', { name: 'Search PG or owner' }).fill('');
  });

  await flow(page, health, ROLE, `open ${OWNER.pgName} from the PG directory`, info, async () => {
    await page.goto('/admin/pgs');
    const directory = page.getByRole('region', { name: 'PG directory' });
    await typeInto(page, directory.getByRole('searchbox', { name: 'Search PG or owner' }), 'Sri Sai');
    await tap(page, directory.getByRole('link', { name: new RegExp(OWNER.pgName) }).first());
    await expect(page).toHaveURL(new RegExp(`/admin/pgs/${OWNER.uid}$`));
    await expect(page.getByRole('main').getByRole('heading', { level: 1, name: OWNER.pgName })).toBeVisible();
    await expect(page.getByRole('main').getByText('Bed occupancy')).toBeVisible();
    await expect(page.getByLabel('Subscription plan')).toContainText(/Growth\s*\d+ of 100 beds/);
  });

  await flow(page, health, ROLE, `find resident ${RESIDENTS.arjun.name} by name`, info, async () => {
    await page.goto('/admin/residents');
    await typeInto(page, page.getByRole('searchbox', { name: 'Search residents by name or mobile number' }), 'arjun');
    await tap(page, page.getByRole('button', { name: 'Search', exact: true }));
    await expect(
      page.getByRole('region', { name: 'Residents', exact: true }).getByText(RESIDENTS.arjun.name).first()
    ).toBeVisible();
  });

  await flow(page, health, ROLE, 'inspect a client error in System Logs', info, async () => {
    await page.goto('/admin/logs');
    await waitForPage(page);
    await tap(page, page.getByRole('button', { name: /Inspect/ }).first());
    const drawer = page.getByRole('dialog');
    await expect(drawer).toBeVisible();
    await expect(
      page
        .getByRole('navigation', { name: 'Primary' })
        .or(page.getByRole('navigation', { name: 'Admin navigation' }))
        .first()
    ).toBeVisible();
    await page.keyboard.press('Escape');
  });

  await flow(page, health, ROLE, `reply to ${OWNER.name} in Owner Support`, info, async () => {
    await page.goto('/admin/support');
    await tap(page, page.getByText(OWNER.pgName).first());
    const input = page.getByRole('textbox', { name: 'Type a message' });
    await typeInto(
      page,
      input,
      'Yes — record each instalment from the resident’s deposit card. The balance shows until it is fully paid.'
    );
    await tap(page, page.getByRole('button', { name: 'Send message' }));
    await expect(page.getByText('record each instalment', { exact: false }).first()).toBeVisible();
  });

  await flow(page, health, ROLE, `approve ${OWNER2.name}'s Growth plan upgrade`, info, async () => {
    await page.goto('/admin/upgrades');
    await waitForPage(page);
    // Each request names the owner and their PG, with the owner id and a link to the PG.
    const card = page.locator('.app-card', { hasText: OWNER2.name });
    await expect(card).toContainText(OWNER2.pgName);
    await expect(card).toContainText(/Owner ID:\s*tour-owner-l/);
    await expect(card.getByRole('link', { name: new RegExp(`Open ${OWNER2.pgName}`) })).toHaveAttribute('href', new RegExp(`/pgs/${OWNER2.uid}$`));
    // Approve THIS owner's request (other owners may have pending requests too).
    await tap(page, card.getByRole('button', { name: 'Approve & Activate Quotas' }).first());
    // Some builds ask to confirm in a dialog; approve there if it appears.
    const confirm = page.getByRole('dialog').getByRole('button', { name: /^(Approve|Confirm|Yes)/ });
    if (await confirm.isVisible({ timeout: 2_000 }).catch(() => false)) await tap(page, confirm.first());
    await expect(page.getByText('Approved').first()).toBeVisible();
    // The upgrade really applied — in the stored account and on screen.
    await expect.poll(() => ownerPlan(OWNER2.uid), { timeout: 15_000 }).toEqual({ plan: 'growth', maxBeds: 100 });
    await page.goto(`/admin/pgs/${OWNER2.uid}`);
    const planTile = page.getByLabel('Subscription plan');
    await expect(planTile).toContainText('Growth');
    await expect(planTile).toContainText(/of 100 beds/);
    await expect(planTile).toContainText(/Until \d{2}\/\d{2}\/\d{4}/);
  });

  await flow(page, health, ROLE, 'admins page lists both admins', info, async () => {
    await page.goto('/admin/admins');
    await expect(page.getByRole('main').getByText(SUPPORT_ADMIN.name).first()).toBeVisible();
  });
});

test(`limited admin ${SUPPORT_ADMIN.name} sees only support + platform pages`, async ({ page }, info) => {
  const health = await prepare(page);
  await flow(page, health, 'Admin (support only)', 'menu hides upgrades, logs and admins', info, async () => {
    await adminSignIn(page, SUPPORT_ADMIN.email);
    const nav = page.getByRole('navigation', { name: 'Admin navigation' });
    await expect(nav.getByRole('link', { name: /Owner Support/ })).toBeVisible();
    for (const hidden of [/Upgrade Requests/, /System Logs/, /^Admins/])
      await expect(nav.getByRole('link', { name: hidden })).toHaveCount(0);
  });
});
