import { expect, test } from '@playwright/test';
import { LINKABLE_STAY, NEW_RESIDENT, OWNER, RESIDENTS, TOUR_PASSWORD } from './data';
import { AUTH, auditLinks, flow, prepare, resetLoginLimits, signIn, tap, typeInto, waitForPage } from './kit';

/** Resident app: a resident with a stay, one mid-conversation, and a brand-new sign-up. */
test.use({ storageState: { cookies: [], origins: [] } });

const RESIDENT_PAGES = /^\/resident\/(home|discover|requests|notifications|tenancy\/[^/]+)$/;

test(`${RESIDENTS.arjun.name}: every resident page, link and stay action`, async ({ page }, info) => {
  const health = await prepare(page);
  const role = 'Resident';

  await flow(page, health, role, `${RESIDENTS.arjun.name} signs in`, info, async () => {
    await signIn(page, RESIDENTS.arjun.email);
    await page.waitForURL('**/resident/home');
    await expect(page.getByText(OWNER.pgName).first()).toBeVisible();
  });
  await page.context().storageState({ path: AUTH.resident, indexedDB: true });

  await auditLinks(page, health, {
    role,
    start: [
      '/resident/home',
      '/resident/tenancy/tour-t-arjun',
      '/resident/discover',
      '/resident/requests',
      '/resident/notifications',
    ],
    scope: (p) => RESIDENT_PAGES.test(p),
    skip: /logout|signout|\/admin|^\/(dashboard|beds|tenants)/,
    maxLinks: 60,
    maxPages: 10,
    info,
    signedIn: true,
  });

  await flow(page, health, role, 'stay page shows rent, bills and notices', info, async () => {
    await page.goto('/resident/tenancy/tour-t-arjun');
    await waitForPage(page);
    const main = page.getByRole('main');
    await expect(main.getByText('102').first()).toBeVisible();
    await expect(main.getByText(/Water supply off on Sunday/).first()).toBeVisible();
  });

  await flow(page, health, role, 'raise a maintenance issue', info, async () => {
    await tap(page, page.getByRole('button', { name: /Raise/ }).first());
    await typeInto(
      page,
      page.getByRole('textbox', { name: 'Describe the problem' }),
      'AC in room 102 is making a loud rattling noise at night.'
    );
    await tap(page, page.getByRole('button', { name: 'Submit Issue' }));
    await expect(page.getByText('AC in room 102 is making a loud rattling noise').first()).toBeVisible();
  });

  await flow(page, health, role, 'update the PG review', info, async () => {
    await tap(page, page.getByRole('button', { name: /Write|Edit/ }).last());
    await tap(page, page.getByRole('button', { name: '5 star' }).first());
    await typeInto(
      page,
      page.getByRole('textbox', { name: 'Your review' }),
      'Clean rooms, homely food and the warden fixes things the same day. Wi-Fi is much better now.'
    );
    await tap(page, page.getByRole('button', { name: 'Post Review' }));
    await expect(page.getByText(/Wi-Fi is much better now/).first()).toBeVisible();
  });

  await flow(page, health, role, 'discover: search Bengaluru PGs and open one', info, async () => {
    await page.goto('/resident/discover');
    await typeInto(page, page.getByPlaceholder(/Search name or area/i), 'HSR');
    await waitForPage(page);
    await tap(page, page.getByRole('button', { name: new RegExp(OWNER.pgName, 'i') }).first());
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(
      page
        .getByRole('dialog')
        .getByText(/Request to Join|You (already )?(live|stay) here|Your PG/i)
        .first()
    ).toBeVisible();
    await page.keyboard.press('Escape');
  });
});

test(`${RESIDENTS.faizan.name}: reads the owner's reply and answers in the chat`, async ({ page }, info) => {
  const health = await prepare(page);
  const role = 'Resident';

  await flow(page, health, role, `${RESIDENTS.faizan.name} replies to ${OWNER.pgName}`, info, async () => {
    await signIn(page, RESIDENTS.faizan.email);
    await page.waitForURL('**/resident/home');
    await page.goto('/resident/requests');
    await expect(page.getByText(/Accepted — let’s talk/i).first()).toBeVisible();
    await tap(page, page.getByRole('button', { name: /^Chat/ }).first());
    await expect(page.getByText(/ask for Manjunath at the gate/)).toBeVisible();
    await typeInto(page, page.getByLabel(/^Message /i), 'Thank you sir, I will come on Saturday at 11 AM.');
    await tap(page, page.getByRole('button', { name: /Send message/i }));
    await expect(page.getByText('Thank you sir, I will come on Saturday at 11 AM.')).toBeVisible();
  });
});

test(`new resident ${NEW_RESIDENT.name} signs up and links their stay with the pass + PIN`, async ({ page }, info) => {
  const health = await prepare(page);
  const role = 'Resident sign-up';
  await resetLoginLimits();

  await flow(page, health, role, 'create a resident account', info, async () => {
    await page.goto('/resident/login');
    await tap(page, page.getByRole('button', { name: 'Sign up' }));
    await typeInto(page, page.getByLabel('Your name'), NEW_RESIDENT.name);
    await typeInto(page, page.getByLabel('Mobile number'), NEW_RESIDENT.phone);
    await typeInto(page, page.getByLabel('Email address'), NEW_RESIDENT.email);
    await typeInto(page, page.getByLabel('Password', { exact: true }), TOUR_PASSWORD);
    await tap(page, page.getByRole('button', { name: 'Create Account' }));
    await page.waitForURL('**/resident/home', { timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'Link your PG stay' })).toBeVisible();
  });

  await flow(
    page,
    health,
    role,
    `link ${LINKABLE_STAY.name}'s stay (${LINKABLE_STAY.bedLabel}) with its pass + PIN`,
    info,
    async () => {
      await typeInto(page, page.getByLabel('Pass link'), `http://localhost:5000/t/${LINKABLE_STAY.token}`);
      await typeInto(page, page.getByLabel('PIN'), LINKABLE_STAY.phone.slice(-4));
      await tap(page, page.getByRole('button', { name: 'Link my stay' }));
      await expect(page.getByText(OWNER.pgName).first()).toBeVisible({ timeout: 30_000 });
    }
  );
});
