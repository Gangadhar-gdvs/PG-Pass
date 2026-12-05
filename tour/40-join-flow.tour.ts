import { expect, test, type TestInfo } from '@playwright/test';
import { JOINER, JOIN_BED_LABEL, OWNER, SRI_SAI_BEDS, TOUR_PASSWORD, bedOf } from './data';
import { AUTH, checkpoint, flow, prepare, resetLoginLimits, tap, typeInto, waitForPage } from './kit';

/**
 * The full "join a PG" journey across two panels at once (two browser windows):
 * a new resident signs up → finds Sri Sai in Discover → requests to join →
 * the owner accepts → they chat → the owner confirms a specific bed → the
 * resident's app shows the stay and the bed shows them as occupied.
 */
test.use({ storageState: { cookies: [], origins: [] } });

/** Two windows → two videos (one per panel), unless videos are off. */
const videoFor = (info: TestInfo, who: string) =>
  process.env.TOUR_VIDEO === 'off' ? {} : { recordVideo: { dir: info.outputPath(`${who}-video`), size: { width: 1366, height: 860 } } };

test(`${JOINER.name} joins ${OWNER.pgName} (resident ⇄ owner)`, async ({ browser }, info) => {
  const bed = bedOf(SRI_SAI_BEDS, JOIN_BED_LABEL);
  const residentCtx = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    ...videoFor(info, 'resident'),
  });
  const ownerCtx = await browser.newContext({ storageState: AUTH.owner, ...videoFor(info, 'owner') });
  const resident = await residentCtx.newPage();
  const owner = await ownerCtx.newPage();
  const rh = await prepare(resident);
  const oh = await prepare(owner);
  const R = 'Join flow · resident';
  const O = 'Join flow · owner';

  try {
    await flow(resident, rh, R, `${JOINER.name} creates an account`, info, async () => {
      await resetLoginLimits();
      await resident.goto('/resident/login');
      await tap(resident, resident.getByRole('button', { name: 'Sign up' }));
      await typeInto(resident, resident.getByLabel('Your name'), JOINER.name);
      await typeInto(resident, resident.getByLabel('Mobile number'), JOINER.phone);
      await typeInto(resident, resident.getByLabel('Email address'), JOINER.email);
      await typeInto(resident, resident.getByLabel('Password', { exact: true }), TOUR_PASSWORD);
      await tap(resident, resident.getByRole('button', { name: 'Create Account' }));
      await resident.waitForURL('**/resident/home', { timeout: 60_000 });
    });

    await flow(resident, rh, R, 'finds the PG in Discover and asks to join', info, async () => {
      await resident.goto('/resident/discover');
      await typeInto(resident, resident.getByPlaceholder(/Search name or area/i), 'Sri Sai');
      await waitForPage(resident);
      await tap(resident, resident.getByRole('button', { name: new RegExp(OWNER.pgName, 'i') }).first());
      await tap(resident, resident.getByRole('button', { name: /Request to Join this PG/i }));
      await expect(resident.getByText(/Request sent/i)).toBeVisible();
      await resident.goto('/resident/requests');
      await expect(resident.getByText(/Waiting for the owner/i).first()).toBeVisible();
    });

    await flow(owner, oh, O, `owner accepts ${JOINER.name} and offers bed ${bed.label}`, info, async () => {
      await owner.goto('/requests');
      const card = owner.locator('article', { hasText: JOINER.name });
      await tap(owner, card.getByRole('button', { name: /Accept & chat/i }));
      await expect(owner.getByRole('log', { name: new RegExp(JOINER.name, 'i') })).toBeVisible();
      await typeInto(
        owner,
        owner.getByLabel(new RegExp(`Message ${JOINER.name}`, 'i')),
        `Hi Rahul, bed ${bed.label} (3-sharing) is free. ₹${bed.rent.toLocaleString('en-IN')} a month with breakfast and dinner, one month deposit.`
      );
      await tap(owner, owner.getByRole('button', { name: /Send message/i }));
    });

    await flow(resident, rh, R, 'sees the acceptance and replies in the chat', info, async () => {
      await resident.reload();
      await expect(resident.getByText(/Accepted — let’s talk/i).first()).toBeVisible();
      await tap(resident, resident.getByRole('button', { name: /^Chat/ }).first());
      await expect(resident.getByText(new RegExp(`bed ${bed.label}`))).toBeVisible();
      await typeInto(
        resident,
        resident.getByLabel(/^Message /i),
        'Sounds good. I will move in tomorrow morning and pay the deposit by UPI.'
      );
      await tap(resident, resident.getByRole('button', { name: /Send message/i }));
    });

    await flow(owner, oh, O, `owner confirms bed ${bed.label} for ${JOINER.name}`, info, async () => {
      await expect(owner.getByText('I will move in tomorrow morning', { exact: false })).toBeVisible({ timeout: 30_000 });
      const sheet = owner.getByRole('dialog');
      await tap(owner, sheet.getByRole('button', { name: /^Confirm room$/i }));
      await sheet.getByLabel(/Bed agreed with the resident/i).selectOption(bed.id);
      await tap(owner, sheet.getByRole('button', { name: /^Confirm room$/i }));
      await expect(owner.getByText(new RegExp(`Room ${bed.room} · Bed ${bed.label}`))).toBeVisible();
    });

    await flow(owner, oh, O, `bed ${bed.label} now shows ${JOINER.name}`, info, async () => {
      await owner.goto('/beds');
      await waitForPage(owner);
      await expect(
        owner
          .getByRole('region', { name: 'Bed inventory' })
          .getByRole('button', { name: new RegExp(`^Bed ${bed.label}, ${JOINER.name}`) })
      ).toBeVisible();
    });

    await flow(resident, rh, R, 'the stay appears in the resident app — no pass or PIN needed', info, async () => {
      await resident.goto('/resident/requests');
      await expect(resident.getByText(/Room confirmed/i).first()).toBeVisible();
      await resident.goto('/resident/home');
      await expect(resident.getByText(OWNER.pgName).first()).toBeVisible();
      await checkpoint(resident, rh, { role: R, kind: 'page', name: 'home with the new stay', info });
    });
  } finally {
    await ownerCtx.close();
    await residentCtx.close();
  }
});
