import { expect, test } from '@playwright/test';
import { ANNEXE, OWNER, RESIDENTS, SRI_SAI_TENANTS, WALKIN, WALKIN_BED_LABEL } from './data';
import { AUTH, auditLinks, checkpoint, flow, prepare, signIn, tap, typeInto, waitForPage } from './kit';

/**
 * Owner panel (Ramesh Gowda — Sri Sai Comforts, 2 properties): sign in, open
 * every menu page, click every link on them, then run the day-to-day flows.
 */
const ROLE = 'Owner';
const OWNER_PAGES =
  /^\/(dashboard|beds|tenants|requests|guests|analytics|reports|expenses|utilities|maintenance|inventory|tasks|visitors|notices|notifications|staff|billing|support|settings|profile)(\/|$)/;

test('owner signs in and opens every menu page', async ({ page }, info) => {
  const health = await prepare(page);

  await flow(page, health, ROLE, `${OWNER.name} signs in`, info, async () => {
    await signIn(page, OWNER.email);
    await page.waitForURL('**/dashboard');
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: new RegExp(OWNER.name.split(' ')[0]),
      })
    ).toBeVisible();
  });
  await page.context().storageState({ path: AUTH.owner, indexedDB: true });

  // Walk the sidebar top to bottom, clicking each entry like a person would.
  const nav = page.getByRole('navigation', { name: 'Owner' });
  const labels = (await nav.getByRole('link').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  for (const label of labels) {
    const t0 = Date.now();
    const from = new URL(page.url()).pathname;
    await tap(page, nav.getByRole('link', { name: label, exact: true }).first());
    await page
      .waitForURL((u) => u.pathname !== from || label === 'Home', {
        timeout: 30_000,
      })
      .catch(() => {});
    await checkpoint(page, health, {
      role: ROLE,
      kind: 'menu',
      name: `menu → ${label}`,
      from,
      info,
      started: t0,
    });
  }
});

test.describe('signed in as the owner', () => {
  test.use({ storageState: AUTH.owner });

  test('owner: every link on every page goes to a working page', async ({ page }, info) => {
    const health = await prepare(page);
    await auditLinks(page, health, {
      role: ROLE,
      start: [
        '/dashboard',
        '/beds',
        '/tenants',
        '/requests',
        '/maintenance',
        '/notices',
        '/expenses',
        '/analytics',
        '/reports',
        '/billing',
        '/settings',
        '/profile',
        '/notifications',
      ],
      scope: (p) => OWNER_PAGES.test(p),
      skip: /logout|signout|\/admin|\/resident\//,
      maxLinks: 160,
      maxPages: 30,
      info,
      signedIn: true,
    });
  });

  test('owner: day-to-day flows', async ({ page }, info) => {
    const health = await prepare(page);
    const inventory = () => page.getByRole('region', { name: 'Bed inventory' });

    await flow(page, health, ROLE, 'Home tiles show live numbers', info, async () => {
      await page.goto('/dashboard');
      const main = page.getByRole('main');
      await expect(main).toContainText(/Total Collection/);
      await expect(main).toContainText(/Pending Dues/);
    });

    await flow(page, health, ROLE, `assign walk-in ${WALKIN.name} to vacant bed ${WALKIN_BED_LABEL}`, info, async () => {
      await page.goto('/beds');
      await waitForPage(page);
      const tile = inventory().getByRole('button', {
        name: new RegExp(`^Bed ${WALKIN_BED_LABEL}, vacant`),
      });
      await tap(page, tile.getByRole('button', { name: 'Assign' }));
      const drawer = page.getByRole('dialog', {
        name: `Assign Bed ${WALKIN_BED_LABEL}`,
      });
      await typeInto(page, drawer.getByRole('textbox', { name: 'Resident Full Name' }), WALKIN.name);
      await typeInto(page, drawer.getByRole('textbox', { name: 'WhatsApp Number' }), WALKIN.phone);
      await tap(
        page,
        drawer.getByRole('button', {
          name: 'Assign Resident & Generate Link',
        })
      );
      await expect(
        page.getByRole('status').filter({
          hasText: `${WALKIN.name} assigned to Bed ${WALKIN_BED_LABEL}`,
        })
      ).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(
        inventory().getByRole('button', {
          name: new RegExp(`^Bed ${WALKIN_BED_LABEL}, ${WALKIN.name}`),
        })
      ).toBeVisible();
    });

    const verify = SRI_SAI_TENANTS.find((t) => t.plan === 'verify')!;
    await flow(page, health, ROLE, `approve ${verify.name}'s UPI payment (${verify.bedLabel})`, info, async () => {
      await page.goto('/beds');
      await waitForPage(page);
      await tap(
        page,
        inventory().getByRole('button', {
          name: new RegExp(`^Bed ${verify.bedLabel}, ${verify.name}`),
        })
      );
      const drawer = page.getByRole('dialog', {
        name: `Bed ${verify.bedLabel}`,
      });
      await expect(drawer.getByRole('heading', { name: verify.name })).toBeVisible();
      await tap(
        page,
        drawer
          .getByRole('button', {
            name: /Approve & Issue HRA Receipt|Mark as Paid/,
          })
          .first()
      );
      await expect(
        page
          .getByRole('status')
          .filter({ hasText: /Receipt REC-\d+|marked Paid|approved/i })
          .first()
      ).toBeVisible();
      await tap(page, drawer.getByRole('button', { name: 'Close' }));
    });

    const pending = SRI_SAI_TENANTS.find((t) => t.id === 'tour-t-nikhil')!;
    await flow(page, health, ROLE, `mark ${pending.name}'s rent as paid in cash (${pending.bedLabel})`, info, async () => {
      await tap(
        page,
        inventory().getByRole('button', {
          name: new RegExp(`^Bed ${pending.bedLabel}, ${pending.name}`),
        })
      );
      const drawer = page.getByRole('dialog', {
        name: `Bed ${pending.bedLabel}`,
      });
      await tap(page, drawer.getByRole('button', { name: 'Mark as Paid' }));
      await expect(
        page.getByRole('status').filter({
          hasText: new RegExp(`Bed ${pending.bedLabel} marked Paid`),
        })
      ).toBeVisible();
      await tap(page, drawer.getByRole('button', { name: 'Close' }));
    });

    await flow(page, health, ROLE, 'filter Rooms & Beds by status from the URL', info, async () => {
      for (const s of ['pending', 'paid', 'verify']) {
        await page.goto(`/beds?status=${s}`);
        await waitForPage(page);
        await expect(inventory()).toBeVisible();
      }
    });

    await flow(page, health, ROLE, 'search the resident directory', info, async () => {
      await page.goto('/tenants');
      await expect(page.getByRole('heading', { name: 'Resident Directory' })).toBeVisible();
      const search = page.getByRole('searchbox', {
        name: /Search residents/i,
      });
      await typeInto(page, search, 'Varun');
      await expect(page.getByRole('row').filter({ hasText: 'Varun Iyer' })).toBeVisible();
      await search.fill('');
    });

    await flow(page, health, ROLE, `accept ${RESIDENTS.tejas.name}'s join request and say hello`, info, async () => {
      await page.goto('/requests');
      const card = page.locator('article', { hasText: RESIDENTS.tejas.name });
      await tap(page, card.getByRole('button', { name: /Accept & chat/i }));
      await expect(
        page.getByRole('log', {
          name: new RegExp(RESIDENTS.tejas.name, 'i'),
        })
      ).toBeVisible();
      await typeInto(
        page,
        page.getByLabel(new RegExp(`Message ${RESIDENTS.tejas.name}`, 'i')),
        'Hi Tejas, a 2-sharing bed is free from the 15th. Come and see it any evening after 6.'
      );
      await tap(page, page.getByRole('button', { name: /Send message/i }));
      await expect(
        page.getByText('Hi Tejas, a 2-sharing bed is free from the 15th.', {
          exact: false,
        })
      ).toBeVisible();
      await page.keyboard.press('Escape');
    });

    await flow(page, health, ROLE, 'publish a notice to residents', info, async () => {
      await page.goto('/notices');
      await tap(page, page.getByRole('button', { name: 'New notice' }).first());
      await typeInto(page, page.getByRole('textbox', { name: 'Title' }), 'Diwali dinner on Friday at 8 PM');
      await typeInto(
        page,
        page.getByRole('textbox', { name: 'Message' }),
        'Special dinner on the terrace this Friday at 8 PM. Please tell Raju by Thursday if you will join.'
      );
      await tap(page, page.getByRole('button', { name: 'Publish notice' }));
      await expect(page.getByRole('main').getByRole('article').filter({ hasText: 'Diwali dinner on Friday' })).toBeVisible();
    });

    await flow(page, health, ROLE, 'work a maintenance ticket: start → resolve', info, async () => {
      await page.goto('/maintenance');
      const ticket = page.getByRole('article').filter({ hasText: 'Geyser in the 102 bathroom' });
      await tap(page, ticket.getByRole('button', { name: 'Start' }));
      await expect(ticket).toContainText(/In progress/i);
      await tap(page, ticket.getByRole('button', { name: 'Mark Resolved' }));
      await expect(ticket).toContainText(/Resolved/);
    });

    await flow(page, health, ROLE, 'record an electrician bill', info, async () => {
      await page.goto('/expenses');
      await typeInto(page, page.getByRole('spinbutton', { name: 'Amount (₹)' }), '1250');
      await typeInto(page, page.getByRole('textbox', { name: 'Vendor (optional)' }), 'Sri Venkateshwara Electricals');
      await tap(page, page.getByRole('button', { name: 'Add Expense' }));
      await expect(
        page.getByRole('main').getByRole('listitem').filter({ hasText: 'Sri Venkateshwara Electricals' })
      ).toContainText('₹1,250');
    });

    await flow(page, health, ROLE, 'log a visitor at the gate', info, async () => {
      await page.goto('/visitors');
      await tap(page, page.getByRole('button', { name: 'Check in', exact: true }));
      await typeInto(page, page.getByLabel('Visitor name'), 'Kavya Nair');
      await tap(page, page.getByRole('button', { name: 'Check in visitor' }));
      await expect(page.getByText('Kavya Nair').first()).toBeVisible();
    });

    await flow(page, health, ROLE, 'give the warden a task', info, async () => {
      await page.goto('/tasks');
      await tap(page, page.getByRole('button', { name: /New task/ }).first());
      await typeInto(page, page.getByLabel('Task', { exact: true }), 'Fix the 2nd-floor corridor tube light');
      await tap(page, page.getByRole('button', { name: /Add task/ }));
      await expect(page.getByText('Fix the 2nd-floor corridor tube light').first()).toBeVisible();
    });

    await flow(page, health, ROLE, 'add an item to room inventory', info, async () => {
      await page.goto('/inventory');
      await tap(page, page.getByRole('button', { name: /^Add item$/ }).first());
      const dialog = page.getByRole('dialog');
      await typeInto(page, dialog.getByLabel('Item name'), 'Usha pedestal fan');
      await tap(page, dialog.getByText('Common area', { exact: true }));
      await typeInto(page, dialog.getByLabel('Quantity'), '2');
      await tap(page, dialog.getByRole('button', { name: 'Add item' }));
      await expect(page.getByText('Usha pedestal fan').first()).toBeVisible();
    });

    await flow(page, health, ROLE, 'open the guest check-in form', info, async () => {
      await page.goto('/guests');
      await tap(page, page.getByRole('button', { name: /Check in/ }).first());
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
    });

    await flow(page, health, ROLE, 'message PGPass support', info, async () => {
      await page.goto('/support');
      const input = page.getByRole('textbox', { name: 'Type a message' });
      await typeInto(page, input, 'Thanks! Also, how do I give the warden access to expenses?');
      await input.press('Enter');
      await expect(
        page
          .getByText('how do I give the warden access to expenses?', {
            exact: false,
          })
          .first()
      ).toBeVisible();
    });

    await flow(page, health, ROLE, `switch to ${ANNEXE.pgName} and back`, info, async () => {
      await page.goto('/beds');
      const switcher = page
        .getByRole('button', { name: /Select property/i })
        .or(page.getByLabel('Select property'))
        .first();
      await tap(page, switcher);
      await tap(page, page.getByRole('option', { name: new RegExp(ANNEXE.pgName) }));
      await waitForPage(page);
      await expect(
        page.getByRole('region', { name: 'Bed inventory' }).getByRole('button', { name: /^Bed A1-A, Rakesh Yadav/ })
      ).toBeVisible();
      await tap(page, switcher);
      await tap(page, page.getByRole('option', { name: new RegExp(OWNER.pgName) }));
      await waitForPage(page);
    });

    await flow(page, health, ROLE, 'reports: CSV export downloads', info, async () => {
      await page.goto('/reports');
      const link = page.getByRole('link', { name: /CSV|Download/i }).first();
      const href = await link.getAttribute('href');
      expect(href).toBeTruthy();
      const res = await page.request.get(href!);
      expect(res.status()).toBeLessThan(400);
      expect((await res.text()).split('\n').length).toBeGreaterThan(1);
    });
  });
});
