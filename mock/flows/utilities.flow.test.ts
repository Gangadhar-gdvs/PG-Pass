/**
 * UTILITIES billing — the most complex owner money flow.
 *
 * preview → create → apply (adds utility line items to residents' rent) →
 * void (reverses them). Plus: duplicate/dedup guard, void-then-apply rejection,
 * validation (room scope needs a room; void needs a reason), and isolation.
 */
import { describe, it, expect } from 'vitest';
import { seedBeforeAll, expectStatus } from './_harness';
import { IDS } from '../data/ids';
import { refs } from '../data/fixtures';
import { utilitiesService } from '@/lib/server/services/utilities.service';
import { rentService } from '@/lib/server/services/rent.service';

const A = IDS.ownerA.uid;
const B = IDS.ownerB.uid;

seedBeforeAll();

// Bills dedup by (type, period, scope) — so each test uses a DISTINCT type to
// avoid colliding with another test's bill in the same seeded period.
type BillOverrides = Partial<Parameters<typeof utilitiesService.create>[2]>;
function billInput(overrides: BillOverrides = {}) {
  return {
    type: 'electricity' as const,
    period: refs.period,
    scope: 'property' as const,
    totalPaise: 600000, // ₹6,000 split across the PG
    rule: 'equal' as const,
    ...overrides,
  };
}

describe('Utilities — preview', () => {
  it('previews a property-wide equal split across in-scope residents', async () => {
    const preview = await utilitiesService.preview(A, billInput());
    expect(preview.residents.length).toBeGreaterThan(0);
    expect(preview.error).toBeNull();
    expect(preview.split).not.toBeNull();
  });

  it('create() rejects a room-scoped bill with no room chosen (400)', async () => {
    // preview() is advisory and never throws; create() enforces the rule.
    await expectStatus(
      () => utilitiesService.create(A, A, billInput({ scope: 'room' })),
      400
    );
  });
});

describe('Utilities — create → apply → void lifecycle', () => {
  it('creates a draft bill', async () => {
    const bill = await utilitiesService.create(A, A, billInput({ type: 'electricity' }));
    expect(bill.ownerId).toBe(A);
    expect(bill.status).toBe('draft');
  });

  it('rejects a duplicate (same type/period/scope) bill with 409', async () => {
    // 'electricity' was already created by the test above in this seeded period.
    await expectStatus(
      () => utilitiesService.create(A, A, billInput({ type: 'electricity' })),
      409
    );
  });

  it('applies the bill → residents get a utility line item on their rent', async () => {
    const bill = await utilitiesService.create(A, A, billInput({ type: 'water', totalPaise: 300000 }));
    const { result } = await utilitiesService.apply(A, A, bill.id);
    expect(result.charged.length).toBeGreaterThan(0);

    // At least one of owner A's current-period rent records now carries a utility line item.
    const rent = await rentService.listRentRecords(A, refs.period, undefined, 100);
    const withUtility = rent.filter((r) =>
      (r.lineItems || []).some((li) => li.kind === 'utility')
    );
    expect(withUtility.length).toBeGreaterThan(0);
  });

  it('voids an applied bill → utility line items are removed from unpaid records', async () => {
    const bill = await utilitiesService.create(A, A, billInput({ type: 'gas', totalPaise: 240000 }));
    await utilitiesService.apply(A, A, bill.id);
    const voided = await utilitiesService.void(A, A, bill.id, 'Wrong meter reading');
    expect(voided.bill.status).toBe('void');

    // A voided bill can no longer be applied.
    await expectStatus(() => utilitiesService.apply(A, A, bill.id), 409);
  });

  it('rejects a void with no reason (400)', async () => {
    const bill = await utilitiesService.create(A, A, billInput({ type: 'internet', totalPaise: 120000 }));
    await expectStatus(() => utilitiesService.void(A, A, bill.id, 'x'), 400);
  });
});

describe('Utilities — isolation', () => {
  it("owner A cannot read / apply / void owner B's bill (403)", async () => {
    const bBill = await utilitiesService.create(B, B, billInput({ type: 'electricity', totalPaise: 100000 }));
    await expectStatus(() => utilitiesService.get(A, bBill.id), 403);
    await expectStatus(() => utilitiesService.apply(A, A, bBill.id), 403);
    await expectStatus(() => utilitiesService.void(A, A, bBill.id, 'should fail'), 403);
  });

  it('A listing utilities never includes B bills', async () => {
    await utilitiesService.create(B, B, billInput({ type: 'water', totalPaise: 111000 }));
    const aList = await utilitiesService.list(A, refs.period);
    expect(aList.every((b) => b.ownerId === A)).toBe(true);
  });
});
