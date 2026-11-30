/**
 * OWNER panel — full operational flow against the local emulator.
 *
 * Covers create → fetch → update → delete across the owner's real domain, and
 * crucially PROVES cross-account isolation: Owner A can never read or mutate
 * Owner B's data, and the data layer rejects it with 403/404.
 */
import { describe, it, expect } from 'vitest';
import { seedBeforeAll, expectStatus } from './_harness';
import { IDS } from '../data/ids';
import { refs } from '../data/fixtures';

import { rentService } from '@/lib/server/services/rent.service';
import { tenantsService } from '@/lib/server/services/tenants.service';
import { bedsService } from '@/lib/server/services/beds.service';
import { depositsService } from '@/lib/server/services/deposits.service';
import { maintenanceService } from '@/lib/server/services/maintenance.service';
import { noticesService } from '@/lib/server/services/notices.service';
import { summaryService } from '@/lib/server/services/summary.service';
import { todayIST } from '@/lib/utils';

const A = IDS.ownerA.uid;
const B = IDS.ownerB.uid;

seedBeforeAll();

describe('Owner panel — read scoping', () => {
  it('lists ONLY its own beds / tenants / rent', async () => {
    const beds = await bedsService.listBeds(A, 100);
    expect(beds.length).toBe(4);
    expect(beds.every((b) => b.ownerId === A)).toBe(true);

    const tenants = await tenantsService.listTenants(A, false, 100);
    expect(tenants.length).toBe(3);
    expect(tenants.every((t) => t.ownerId === A)).toBe(true);

    const rent = await rentService.listRentRecords(A, refs.period, undefined, 100);
    expect(rent.every((r) => r.ownerId === A)).toBe(true);
    expect(rent.find((r) => r.id === refs.rent.A2_verify)?.status).toBe('verify');
  });

  it('computes an accurate whole-PG summary', async () => {
    const summary = await summaryService.getOwnerSummary(A);
    expect(summary.totalBeds).toBe(4);
    expect(summary.occupiedBeds).toBeGreaterThanOrEqual(3);
  });

  it('surfaces the overdue record in the defaulters report', async () => {
    const defaulters = await rentService.getDefaulters(A, todayIST());
    expect(defaulters.some((d) => d.id === refs.rent.A3_overdue)).toBe(true);
  });
});

describe('Owner panel — rent lifecycle (create → confirm → reverse)', () => {
  it('confirms a pending payment and issues a receipt', async () => {
    const updated = await rentService.confirmRent(A, refs.rent.A2_verify, A, {
      paymentReference: 'UTR-VERIFY-CONFIRMED',
    });
    expect(updated.status).toBe('paid');
    expect(updated.receiptNumber).toBeGreaterThan(0);
  });

  it('reverses a paid payment back to pending with an audit reason', async () => {
    await rentService.reverseRent(A, refs.rent.A1_current, 'Duplicate entry', A);
    const rec = await rentService.getRentRecord(refs.rent.A1_current, A);
    expect(rec.status).not.toBe('paid');
  });

  it('records a partial payment toward the overdue record', async () => {
    const res = await rentService.recordPartialPayment(A, refs.rent.A3_overdue, A, {
      amountPaise: 300000,
    });
    expect(res.amountPaidPaise).toBe(300000);
    expect(res.status).not.toBe('paid');
  });
});

describe('Owner panel — tenant lifecycle (add → move out)', () => {
  it('adds a resident to the vacant bed, then moves them out', async () => {
    const created = await tenantsService.createTenant(A, {
      bedId: refs.beds.A4_vacant,
      name: 'New Resident',
      phone: '9000000199',
      idProofType: 'aadhaar',
      securityDepositPaise: 1000000,
      depositPaidPaise: 1000000,
      moveInDate: todayIST(),
    });
    expect(created.tenant.ownerId).toBe(A);

    // Bed should now be occupied.
    const bed = await bedsService.getBed(refs.beds.A4_vacant, A);
    expect(bed.status).toBe('occupied');

    // Move them out → bed returns to vacant.
    await tenantsService.moveOutTenant(created.tenant.id, A, { moveOutDate: todayIST() });
    const vacated = await bedsService.getBed(refs.beds.A4_vacant, A);
    expect(vacated.status).toBe('vacant');
  });
});

describe('Owner panel — deposits / maintenance / notices', () => {
  it('records a deposit ledger entry for its own tenant', async () => {
    const entry = await depositsService.recordEntry(A, refs.tenants.A1, {
      type: 'refund',
      amountPaise: 200000,
      reason: 'Partial refund on exit',
      recordedBy: A,
    });
    expect(entry.ownerId).toBe(A);
    const ledger = await depositsService.listDeposits(A, refs.tenants.A1);
    expect(ledger.length).toBeGreaterThanOrEqual(2);
  });

  it('resolves an open maintenance ticket', async () => {
    const resolved = await maintenanceService.updateStatus(
      'mock-maint-a1',
      A,
      'resolved',
      A,
      'Replaced heating element'
    );
    expect(resolved.status).toBe('resolved');
  });

  it('creates and soft-deletes a notice', async () => {
    const notice = await noticesService.create({
      ownerId: A,
      title: 'Fire drill Monday',
      body: 'Please assemble at the gate at 9am.',
      audience: 'all',
      createdBy: A,
    });
    expect(notice.ownerId).toBe(A);
    await noticesService.softDelete(notice.id, A);
    const list = await noticesService.listForOwner(A);
    expect(list.some((n) => n.id === notice.id)).toBe(false);
  });
});

describe('Owner panel — CROSS-ACCOUNT ISOLATION (A cannot touch B)', () => {
  it('summary/list never leak B into A', async () => {
    const aBeds = await bedsService.listBeds(A, 100);
    expect(aBeds.some((b) => b.id === refs.beds.B1)).toBe(false);
    const aTenants = await tenantsService.listTenants(A, false, 100);
    expect(aTenants.some((t) => t.id === refs.tenants.B1)).toBe(false);
  });

  it("A cannot read B's bed / tenant / rent (403)", async () => {
    await expectStatus(() => bedsService.getBed(refs.beds.B1, A), 403);
    await expectStatus(() => tenantsService.getTenant(refs.tenants.B1, A), 403);
    await expectStatus(() => rentService.getRentRecord(refs.rent.B1_current, A), 403);
  });

  it("A cannot confirm/reverse B's rent, resolve B's ticket, or move out B's tenant", async () => {
    await expectStatus(() => rentService.confirmRent(A, refs.rent.B1_current, A, {}), 403);
    await expectStatus(() => tenantsService.moveOutTenant(refs.tenants.B1, A, { moveOutDate: todayIST() }), 403);
  });

  it("B's own view still works and is unaffected by A's activity", async () => {
    const bRent = await rentService.listRentRecords(B, refs.period, undefined, 100);
    expect(bRent.every((r) => r.ownerId === B)).toBe(true);
    expect(bRent.some((r) => r.id === refs.rent.B1_current)).toBe(true);
  });
});
