import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createFakeDb } from './helpers/fakeFirestore';
import { cleanMenu, emptyMenu, todayMenuDay } from '@/lib/messMenu';

/** Weekly mess menu (roadmap, 8 Dec 2026). */
const db = createFakeDb();
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));
const { messMenuService } = await import('@/lib/server/services/messMenu.service');

beforeEach(() => {
  db.reset();
  db.seed('properties', 'p2', { ownerId: 'o1' });
  db.seed('properties', 'px', { ownerId: 'o2' });
});

describe('menu helpers', () => {
  it('cleanMenu keeps known days/meals only, trims and caps text', () => {
    const m = cleanMenu({ mon: { breakfast: '  Idli   sambar ', brunch: 'x' }, funday: { lunch: 'x' }, tue: { dinner: 'y'.repeat(500) } });
    expect(m.mon.breakfast).toBe('Idli sambar');
    expect(m.mon).not.toHaveProperty('brunch');
    expect(m).not.toHaveProperty('funday');
    expect(m.tue.dinner).toHaveLength(120);
    expect(cleanMenu(null)).toEqual(emptyMenu());
  });
  it('today is the India day (Tue 8 Dec 2026 23:00 UTC = Wed 9 Dec 4:30 am IST)', () => {
    expect(todayMenuDay(new Date(Date.UTC(2026, 11, 7, 12)))).toBe('mon');
    expect(todayMenuDay(new Date(Date.UTC(2026, 11, 8, 23)))).toBe('wed');
    expect(todayMenuDay(new Date(Date.UTC(2026, 11, 8, 17)))).toBe('tue');
  });
});

describe('messMenuService', () => {
  it('saves per PG, keeps the previous version, and is shown to that PG’s residents only', async () => {
    await messMenuService.save('o1', 'p2', { days: { mon: { lunch: 'Rajma chawal' } }, note: 'Dinner 8–10 pm' }, 'o1');
    await messMenuService.save('o1', 'p2', { days: { mon: { lunch: 'Chole rice' } } }, 'o1');
    expect((await messMenuService.get('o1', 'p2')).menu.mon.lunch).toBe('Chole rice');
    expect((db.read('mess_menus', 'p2')?.previous as { days: { mon: { lunch: string } } }).days.mon.lunch).toBe('Rajma chawal');

    expect((await messMenuService.getForStay({ ownerId: 'o1', propertyId: 'p2' }))?.menu.mon.lunch).toBe('Chole rice');
    expect(await messMenuService.getForStay({ ownerId: 'o1' })).toBeNull(); // primary PG has none
    expect(await messMenuService.getForStay({ ownerId: 'o2', propertyId: 'p2' })).toBeNull(); // not their PG
  });
  it('an owner cannot read or write another owner’s PG menu', async () => {
    await expect(messMenuService.save('o1', 'px', { days: {} }, 'o1')).rejects.toThrow(/Unauthorized/);
    await expect(messMenuService.get('o1', 'px')).rejects.toThrow(/Unauthorized/);
  });
});
