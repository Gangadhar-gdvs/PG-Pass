import { test, expect, type Browser } from '@playwright/test';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { OWNER, OWNER_STATE, PASSWORD, PROJECT_ID, signInViaForm } from './fixtures';

/**
 * Golden path — resident JOIN flow across both panels:
 *   resident finds the PG in Discover → requests to join → owner accepts →
 *   they chat → owner confirms a specific bed → the resident's app shows the stay.
 *
 * Self-contained (its own resident account + spare bed, created here) and named
 * `zz-` so it runs last: it occupies a bed and lists the PG, which must not
 * disturb the other specs. global-setup wipes everything owned by the e2e owner
 * on the next run.
 */

process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';

const JOINER = { uid: 'e2e-joiner-1', email: 'e2e.joiner@pgpass-e2e.test', name: 'Jaya Joiner', phone: '9000055501' };
const BED = { id: `${OWNER.uid}_990_990-A`, room: '990', label: '990-A' };

async function seed() {
  const app = initializeApp({ projectId: PROJECT_ID }, `e2e-join-${Date.now()}`);
  try {
    const auth = getAuth(app);
    const db = getFirestore(app);
    await auth.deleteUser(JOINER.uid).catch(() => {});
    await auth.createUser({ uid: JOINER.uid, email: JOINER.email, password: PASSWORD, displayName: JOINER.name });
    await auth.setCustomUserClaims(JOINER.uid, { role: 'resident' });
    const now = Timestamp.now();
    await Promise.all([
      db.doc(`residents/${JOINER.uid}`).set({ id: JOINER.uid, name: JOINER.name, phone: JOINER.phone, email: JOINER.email, createdAt: now, updatedAt: now }),
      db.doc(`properties/${OWNER.uid}`).set({ isListed: true }, { merge: true }),
      db.doc(`beds/${BED.id}`).set({
        id: BED.id, ownerId: OWNER.uid, propertyId: OWNER.uid, roomNumber: BED.room, bedLabel: BED.label,
        floor: 9, rentAmountPaise: 650000, monthlyRent: 6500, status: 'vacant',
        tenantId: null, tenantName: null, tenantPhone: null, deletedAt: null, createdAt: now, updatedAt: now,
      }),
    ]);
  } finally {
    await deleteApp(app);
  }
}

async function residentPage(browser: Browser) {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await page.goto('/login');
  await signInViaForm(page, { email: JOINER.email });
  await page.waitForURL('**/resident/home');
  return page;
}

test.describe('Join a PG (resident ⇄ owner)', () => {
  test.beforeAll(seed);

  test('request → accept → chat → confirm room → resident sees the stay', async ({ browser }) => {
    test.setTimeout(180_000);

    // 1. Resident requests to join from Discover.
    const resident = await residentPage(browser);
    await resident.goto('/resident/discover');
    await resident.getByRole('button', { name: new RegExp(OWNER.pgName, 'i') }).first().click();
    await resident.getByRole('button', { name: /Request to Join this PG/i }).click();
    await expect(resident.getByText(/Request sent/i)).toBeVisible();
    await resident.goto('/resident/requests');
    await expect(resident.getByText(/Waiting for the owner/i).first()).toBeVisible();

    // 2. Owner accepts — that opens the chat, nothing is allocated yet.
    const ownerCtx = await browser.newContext({ storageState: OWNER_STATE });
    const owner = await ownerCtx.newPage();
    await owner.goto('/requests');
    const card = owner.locator('article', { hasText: JOINER.name });
    await card.getByRole('button', { name: /Accept & chat/i }).click();
    await expect(owner.getByRole('log', { name: new RegExp(JOINER.name, 'i') })).toBeVisible();
    await owner.getByLabel(new RegExp(`Message ${JOINER.name}`, 'i')).fill('Hi Jaya, 990-A is free from today.');
    await owner.getByRole('button', { name: /Send message/i }).click();
    await expect(owner.getByText('Hi Jaya, 990-A is free from today.')).toBeVisible();

    // 3. Resident sees the acceptance + owner's message and replies.
    await resident.reload();
    await expect(resident.getByText(/Accepted — let’s talk/i).first()).toBeVisible();
    await resident.getByRole('button', { name: /^Chat/ }).first().click();
    await expect(resident.getByText('Hi Jaya, 990-A is free from today.')).toBeVisible();
    await resident.getByLabel(/^Message /i).fill('Great, I will take it.');
    await resident.getByRole('button', { name: /Send message/i }).click();
    await expect(resident.getByText('Great, I will take it.')).toBeVisible();

    // 4. Owner confirms the agreed bed.
    await expect(owner.getByText('Great, I will take it.')).toBeVisible({ timeout: 20_000 });
    const sheet = owner.getByRole('dialog');
    await sheet.getByRole('button', { name: /^Confirm room$/i }).click(); // chat → confirm form
    await sheet.getByLabel(/Bed agreed with the resident/i).selectOption(BED.id);
    await sheet.getByRole('button', { name: /^Confirm room$/i }).click(); // submit
    await expect(owner.getByText(new RegExp(`Room ${BED.room} · Bed ${BED.label}`))).toBeVisible();

    // 5. The stay is linked to the resident's ACCOUNT — no pass/PIN step needed.
    await resident.goto('/resident/requests');
    await expect(resident.getByText(/Room confirmed/i).first()).toBeVisible();
    await resident.goto('/resident/home');
    await expect(resident.getByText(new RegExp(OWNER.pgName, 'i')).first()).toBeVisible();

    await ownerCtx.close();
    await resident.context().close();
  });
});
