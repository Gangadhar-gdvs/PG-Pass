/**
 * DAY-TO-DAY OPS — guests, visitors, staff tasks, expenses, inventory assets.
 * Each: create → list → mutate/checkout/delete → isolation.
 */
import { describe, it, expect } from 'vitest';
import { seedBeforeAll, expectStatus } from './_harness';
import { IDS } from '../data/ids';
import { refs } from '../data/fixtures';
import { guestsService } from '@/lib/server/services/guests.service';
import { visitorsService } from '@/lib/server/services/visitors.service';
import { tasksService } from '@/lib/server/services/tasks.service';
import { expensesService } from '@/lib/server/services/expenses.service';
import { assetsService } from '@/lib/server/services/assets.service';
import { todayIST, getCurrentPeriod } from '@/lib/utils';

const A = IDS.ownerA.uid;
const B = IDS.ownerB.uid;
const actor = { uid: A, role: 'owner' as const };

function tomorrowIso(): string {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

seedBeforeAll();

describe('Guests — check in on a vacant bed, then check out', () => {
  it('checks in a per-night guest and checks them out', async () => {
    const stay = await guestsService.checkIn(A, A, {
      bedId: refs.beds.A4_vacant,
      name: 'Weekend Guest',
      checkInDate: todayIST(),
      checkOutDate: tomorrowIso(),
      billingMode: 'per_night',
      nightlyRatePaise: 60000,
      amountPaidPaise: 60000,
    });
    expect(stay.ownerId).toBe(A);
    const active = await guestsService.list(A, 'active');
    expect(active.some((g) => g.id === stay.id)).toBe(true);

    await guestsService.checkOut(A, stay.id);
    const stillActive = await guestsService.list(A, 'active');
    expect(stillActive.some((g) => g.id === stay.id)).toBe(false);
  });

  it("owner B cannot check out owner A's guest (403)", async () => {
    const stay = await guestsService.checkIn(A, A, {
      bedId: refs.beds.A4_vacant,
      name: 'Another Guest',
      checkInDate: todayIST(),
      checkOutDate: tomorrowIso(),
      billingMode: 'flat',
      flatTotalPaise: 150000,
    });
    await expectStatus(() => guestsService.checkOut(B, stay.id), 403);
  });
});

describe('Visitors — log + checkout', () => {
  it('logs a visitor and checks them out', async () => {
    const v = await visitorsService.checkIn({
      ownerId: A,
      name: 'Courier',
      purpose: 'Delivery',
      recordedBy: A,
    });
    expect(v.ownerId).toBe(A);
    const out = await visitorsService.checkOut(v.id, A);
    expect(out.status).not.toBe('in');
  });

  it("owner B cannot check out owner A's visitor (403)", async () => {
    const v = await visitorsService.checkIn({ ownerId: A, name: 'Guest2', recordedBy: A });
    await expectStatus(() => visitorsService.checkOut(v.id, B), 403);
  });
});

describe('Staff tasks — create → done → soft-delete', () => {
  it('creates a task, marks it done, then soft-deletes it', async () => {
    const task = await tasksService.create({ ownerId: A, title: 'Clean common area', createdBy: A });
    expect(task.status).toBe('open');
    const done = await tasksService.setStatus(task.id, A, 'done', A);
    expect(done.status).toBe('done');
    await tasksService.softDelete(task.id, A);
    const list = await tasksService.list(A);
    expect(list.some((t) => t.id === task.id)).toBe(false);
  });

  it("owner B cannot change owner A's task (403)", async () => {
    const task = await tasksService.create({ ownerId: A, title: 'A-only task', createdBy: A });
    await expectStatus(() => tasksService.setStatus(task.id, B, 'done', B), 403);
  });
});

describe('Expenses — create → list → delete', () => {
  it('records an expense and lists it in the period total', async () => {
    const exp = await expensesService.create(A, A, {
      category: 'maintenance',
      amountPaise: 450000,
      date: todayIST(),
      note: 'Plumber visit',
    });
    expect(exp.ownerId).toBe(A);
    const total = await expensesService.totalForPeriod(A, getCurrentPeriod());
    expect(total).toBeGreaterThanOrEqual(450000);
    await expensesService.delete(A, exp.id);
  });

  it('rejects a non-positive amount (400)', async () => {
    await expectStatus(
      () => expensesService.create(A, A, { category: 'other', amountPaise: 0, date: todayIST() }),
      400
    );
  });

  it("owner B cannot delete owner A's expense (403)", async () => {
    const exp = await expensesService.create(A, A, { category: 'other', amountPaise: 10000, date: todayIST() });
    await expectStatus(() => expensesService.delete(B, exp.id), 403);
  });
});

describe('Inventory assets — create → update → soft-delete', () => {
  it('creates an asset, updates it, then soft-deletes it', async () => {
    const asset = await assetsService.create(A, actor, {
      location: 'room',
      roomNumber: '101',
      name: 'Ceiling fan',
      category: 'appliance',
      quantity: 2,
      condition: 'good',
    });
    expect(asset.ownerId).toBe(A);

    const updated = await assetsService.update(A, actor, asset.id, { condition: 'damaged' });
    expect(updated.condition).toBe('damaged');

    await assetsService.softDelete(A, actor, asset.id, 'Discarded');
    const { assets } = await assetsService.list(A);
    expect(assets.some((x) => x.id === asset.id)).toBe(false);
  });

  it("owner B cannot read / update owner A's asset (403)", async () => {
    const asset = await assetsService.create(A, actor, {
      location: 'common',
      name: 'Sofa',
      category: 'furniture',
      quantity: 1,
    });
    await expectStatus(() => assetsService.get(B, asset.id), 403);
    await expectStatus(() => assetsService.update(B, { uid: B, role: 'owner' }, asset.id, { quantity: 5 }), 403);
  });
});
