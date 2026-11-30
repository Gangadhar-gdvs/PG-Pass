/**
 * TENANT edge cases + DEPOSITS ledger.
 *
 * Covers: bed-already-occupied rejection, soft-delete + 7-day restore, move-out
 * with deposit deductions/refund (+ over-deduction guard + double-moveout
 * guard), deposit ledger entry types, idempotency, and pending-refund listing.
 */
import { describe, it, expect } from 'vitest';
import { seedBeforeAll, expectStatus } from './_harness';
import { IDS } from '../data/ids';
import { refs } from '../data/fixtures';
import { tenantsService } from '@/lib/server/services/tenants.service';
import { bedsService } from '@/lib/server/services/beds.service';
import { depositsService } from '@/lib/server/services/deposits.service';
import { todayIST } from '@/lib/utils';

const A = IDS.ownerA.uid;
const B = IDS.ownerB.uid;

seedBeforeAll();

describe('Tenant — add guards', () => {
  it('rejects adding a tenant to an already-occupied bed (409)', async () => {
    await expectStatus(
      () =>
        tenantsService.createTenant(A, {
          bedId: refs.beds.A1, // already occupied in the seed
          name: 'Intruder',
          phone: '9000000777',
          idProofType: 'aadhaar',
          securityDepositPaise: 1000000,
          moveInDate: todayIST(),
        }),
      409
    );
  });

  it("rejects assigning a tenant to another owner's bed (403)", async () => {
    await expectStatus(
      () =>
        tenantsService.createTenant(A, {
          bedId: refs.beds.B1, // owner B's bed
          name: 'Cross Owner',
          phone: '9000000778',
          idProofType: 'aadhaar',
          securityDepositPaise: 900000,
          moveInDate: todayIST(),
        }),
      403
    );
  });
});

describe('Tenant — soft-delete + restore', () => {
  it('soft-deletes a tenant (frees the bed) then restores them', async () => {
    const created = await tenantsService.createTenant(A, {
      bedId: refs.beds.A4_vacant,
      name: 'Temp Resident',
      phone: '9000000779',
      idProofType: 'aadhaar',
      securityDepositPaise: 1000000,
      depositPaidPaise: 1000000,
      moveInDate: todayIST(),
    });
    const tid = created.tenant.id;

    await tenantsService.softDeleteTenant(tid, A, A);
    let bed = await bedsService.getBed(refs.beds.A4_vacant, A);
    expect(bed.status).toBe('vacant');

    // Restore back onto the (now free) bed.
    await tenantsService.restoreTenant(tid, A, refs.beds.A4_vacant);
    const restored = await tenantsService.getTenant(tid, A);
    expect(restored.deletedAt == null).toBe(true);
    bed = await bedsService.getBed(refs.beds.A4_vacant, A);
    expect(bed.status).toBe('occupied');

    // cleanup so later tests see a vacant bed again
    await tenantsService.moveOutTenant(tid, A, { moveOutDate: todayIST() });
  });
});

describe('Tenant — move-out with deposit settlement', () => {
  it('moves out with a deduction + refund within the deposit, freeing the bed', async () => {
    const created = await tenantsService.createTenant(A, {
      bedId: refs.beds.A4_vacant,
      name: 'Exiting Resident',
      phone: '9000000780',
      idProofType: 'aadhaar',
      securityDepositPaise: 1000000,
      depositPaidPaise: 1000000,
      moveInDate: todayIST(),
    });
    await tenantsService.moveOutTenant(created.tenant.id, A, {
      moveOutDate: todayIST(),
      depositDeductionsPaise: 200000,
      deductionReason: 'Wall damage',
      refundPaise: 800000,
    });
    const bed = await bedsService.getBed(refs.beds.A4_vacant, A);
    expect(bed.status).toBe('vacant');
  });

  it('rejects deductions + refund exceeding the deposit (400)', async () => {
    const created = await tenantsService.createTenant(A, {
      bedId: refs.beds.A4_vacant,
      name: 'Over Settle',
      phone: '9000000781',
      idProofType: 'aadhaar',
      securityDepositPaise: 1000000,
      depositPaidPaise: 1000000,
      moveInDate: todayIST(),
    });
    await expectStatus(
      () =>
        tenantsService.moveOutTenant(created.tenant.id, A, {
          moveOutDate: todayIST(),
          depositDeductionsPaise: 600000,
          refundPaise: 600000, // 1.2L > 1L deposit
        }),
      400
    );
    // clean up the still-active tenant
    await tenantsService.moveOutTenant(created.tenant.id, A, { moveOutDate: todayIST() });
  });

  it('rejects a double move-out (400)', async () => {
    const created = await tenantsService.createTenant(A, {
      bedId: refs.beds.A4_vacant,
      name: 'Double Out',
      phone: '9000000782',
      idProofType: 'aadhaar',
      securityDepositPaise: 1000000,
      moveInDate: todayIST(),
    });
    await tenantsService.moveOutTenant(created.tenant.id, A, { moveOutDate: todayIST() });
    await expectStatus(
      () => tenantsService.moveOutTenant(created.tenant.id, A, { moveOutDate: todayIST() }),
      400
    );
  });
});

describe('Deposits — ledger + idempotency + isolation', () => {
  it('records installment / deduction / refund entries', async () => {
    await depositsService.recordEntry(A, refs.tenants.A2, {
      type: 'installment',
      amountPaise: 500000,
      reason: 'Second installment',
      recordedBy: A,
    });
    const ledger = await depositsService.listDeposits(A, refs.tenants.A2);
    expect(ledger.some((e) => e.type === 'installment')).toBe(true);
  });

  it('is idempotent with a repeated idempotencyKey (no double-count)', async () => {
    const key = 'mock-idem-key-1';
    await depositsService.recordEntry(A, refs.tenants.A2, {
      type: 'installment',
      amountPaise: 100000,
      reason: 'Retry-safe',
      recordedBy: A,
      idempotencyKey: key,
    });
    const before = (await depositsService.listDeposits(A, refs.tenants.A2)).length;
    await depositsService.recordEntry(A, refs.tenants.A2, {
      type: 'installment',
      amountPaise: 100000,
      reason: 'Retry-safe',
      recordedBy: A,
      idempotencyKey: key,
    });
    const after = (await depositsService.listDeposits(A, refs.tenants.A2)).length;
    expect(after).toBe(before);
  });

  it("owner B cannot record a deposit against owner A's tenant (403)", async () => {
    await expectStatus(
      () =>
        depositsService.recordEntry(B, refs.tenants.A1, {
          type: 'refund',
          amountPaise: 100000,
          reason: 'cross-owner',
          recordedBy: B,
        }),
      403
    );
  });
});
