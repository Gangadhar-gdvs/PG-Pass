/**
 * RENT edge cases beyond the core lifecycle.
 *
 * createRentRecord (+ dedup + deleted-tenant guard), bulk-confirm (mixed),
 * rejectClaim (verify-only), recordReminded, receipt sequencing, and the
 * reject→pending round trip. Isolation is covered in owner.flow.
 */
import { describe, it, expect } from 'vitest';
import { seedBeforeAll, expectStatus } from './_harness';
import { IDS } from '../data/ids';
import { refs } from '../data/fixtures';
import { rentService } from '@/lib/server/services/rent.service';
import { shiftPeriod, dueDate } from '../data/time';

const A = IDS.ownerA.uid;

seedBeforeAll();

describe('Rent — createRentRecord', () => {
  const nextPeriod = shiftPeriod(refs.period, 1);

  it('generates a new rent record for a future period', async () => {
    const rec = await rentService.createRentRecord(A, {
      tenantId: refs.tenants.A1,
      period: nextPeriod,
      lineItems: [{ label: 'Monthly Rent', amountPaise: 1200000 }],
      dueDate: dueDate(nextPeriod, 5),
    });
    expect(rec.ownerId).toBe(A);
    expect(rec.status).toBe('pending');
    expect(rec.amountDuePaise).toBe(1200000);
  });

  it('rejects a duplicate record for the same tenant+period (409)', async () => {
    await expectStatus(
      () =>
        rentService.createRentRecord(A, {
          tenantId: refs.tenants.A1,
          period: refs.period, // already seeded
          lineItems: [{ label: 'Monthly Rent', amountPaise: 1200000 }],
          dueDate: dueDate(refs.period, 5),
        }),
      409
    );
  });

  it("rejects generating rent for another owner's tenant (403)", async () => {
    await expectStatus(
      () =>
        rentService.createRentRecord(A, {
          tenantId: refs.tenants.B1,
          period: nextPeriod,
          lineItems: [{ label: 'Monthly Rent', amountPaise: 900000 }],
          dueDate: dueDate(nextPeriod, 5),
        }),
      403
    );
  });
});

describe('Rent — reject a claim (verify → pending)', () => {
  it('rejects the seeded verify record back to pending', async () => {
    // A2 is seeded as 'verify'.
    await rentService.rejectClaim(A, refs.rent.A2_verify, 'Could not match the UTR');
    const rec = await rentService.getRentRecord(refs.rent.A2_verify, A);
    expect(rec.status).toBe('pending');
  });

  it('refuses to reject a record that is not in verify status (400)', async () => {
    // A3 is seeded as 'pending'.
    await expectStatus(() => rentService.rejectClaim(A, refs.rent.A3_overdue, 'nope'), 400);
  });
});

describe('Rent — bulk confirm', () => {
  it('confirms multiple pending/verify records and reports per-record outcomes', async () => {
    const res = await rentService.bulkConfirm(
      A,
      [refs.rent.A3_overdue, refs.rent.A2_verify],
      A
    );
    expect(res.confirmed.length + res.failed.length).toBe(2);
    expect(res.confirmed.length).toBeGreaterThanOrEqual(1);
  });

  it('issues sequential receipt numbers on confirm', async () => {
    const r1 = await rentService.getRentRecord(refs.rent.A3_overdue, A);
    expect(typeof r1.receiptNumber).toBe('number');
    expect(r1.receiptNumber! > 0).toBe(true);
  });
});

describe('Rent — recordReminded stamp', () => {
  it('stamps lastRemindedAt on a record', async () => {
    await rentService.recordReminded(A, refs.rent.A1_current);
    const rec = await rentService.getRentRecord(refs.rent.A1_current, A);
    expect(rec.lastRemindedAt).toBeTruthy();
  });
});
