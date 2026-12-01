import { describe, it, expect } from 'vitest';
import type { Bed } from '@/types';
import {
  bedHasOccupant,
  bedLabelTaken,
  bedPeriodStatus,
  floorOccupancy,
  labelPeriod,
  nextFreeRoomNumber,
  normalizeBedLabel,
  occupancyKind,
  rentInputToPaise,
  shiftPeriod,
} from '@/components/owner/beds/bedStatus';

const bed = (over: Partial<Bed> = {}): Bed => ({
  id: 'p_101_101-A',
  ownerId: 'o1',
  floor: 1,
  roomNumber: '101',
  bedLabel: '101-A',
  monthlyRent: 8000,
  status: 'vacant',
  ...over,
});

describe('bedPeriodStatus', () => {
  it('free / maintenance / guest beds ignore rent records', () => {
    expect(bedPeriodStatus(bed({ status: 'vacant' }), { status: 'pending' })).toBe('vacant');
    expect(bedPeriodStatus(bed({ status: 'maintenance' }))).toBe('maintenance');
    expect(bedPeriodStatus(bed({ status: 'guest' }), { status: 'pending' })).toBe('guest');
  });

  it('an occupied bed takes its payment state from the month’s record', () => {
    const occupied = bed({ status: 'occupied', tenantId: 't1' });
    expect(bedPeriodStatus(occupied, { status: 'pending' })).toBe('due');
    expect(bedPeriodStatus(occupied, { status: 'verify' })).toBe('verify');
    expect(bedPeriodStatus(occupied, { status: 'paid' })).toBe('paid');
  });

  it('no record or a cancelled bill is "no bill", never due', () => {
    const occupied = bed({ status: 'occupied', tenantId: 't1' });
    expect(bedPeriodStatus(occupied)).toBe('noBill');
    expect(bedPeriodStatus(occupied, null)).toBe('noBill');
    expect(bedPeriodStatus(occupied, { status: 'cancelled' })).toBe('noBill');
  });

  it('ignores the legacy month-agnostic bed status for payment state', () => {
    expect(bedPeriodStatus(bed({ status: 'paid', tenantId: 't1' }), { status: 'pending' })).toBe('due');
    expect(bedPeriodStatus(bed({ status: 'paid', tenantId: 't1' }))).toBe('noBill');
  });
});

describe('bedHasOccupant / occupancyKind', () => {
  it('vacant and maintenance beds without a resident are free', () => {
    expect(bedHasOccupant(bed({ status: 'vacant' }))).toBe(false);
    expect(bedHasOccupant(bed({ status: 'maintenance' }))).toBe(false);
  });

  it('residents and guests occupy the bed (status changes go through move-out / checkout)', () => {
    expect(bedHasOccupant(bed({ status: 'occupied', tenantId: 't1' }))).toBe(true);
    expect(bedHasOccupant(bed({ status: 'guest' }))).toBe(true);
    // A stale tenantId on a "vacant" bed still blocks edits, like the API.
    expect(bedHasOccupant(bed({ status: 'vacant', tenantId: 't1' }))).toBe(true);
  });

  it('buckets beds for counts', () => {
    expect(occupancyKind(bed({ status: 'vacant' }))).toBe('vacant');
    expect(occupancyKind(bed({ status: 'maintenance' }))).toBe('maintenance');
    expect(occupancyKind(bed({ status: 'guest' }))).toBe('guest');
    expect(occupancyKind(bed({ status: 'occupied' }))).toBe('occupied');
    expect(occupancyKind(bed({ status: 'pending' }))).toBe('occupied');
  });
});

describe('floorOccupancy', () => {
  it('groups by floor (ascending) with per-floor counts, rooms in numeric order', () => {
    const floors = floorOccupancy([
      bed({ id: 'a', floor: 2, roomNumber: '201', bedLabel: '201-A', status: 'occupied', tenantId: 't1' }),
      bed({ id: 'b', floor: 1, roomNumber: '110', bedLabel: '110-A', status: 'vacant' }),
      bed({ id: 'c', floor: 1, roomNumber: '102', bedLabel: '102-B', status: 'maintenance' }),
      bed({ id: 'd', floor: 1, roomNumber: '102', bedLabel: '102-A', status: 'guest' }),
      bed({ id: 'e', floor: 2, roomNumber: '201', bedLabel: '201-B', status: 'vacant' }),
    ]);
    expect(floors.map((f) => f.floor)).toEqual([1, 2]);
    expect(floors[0]).toMatchObject({ rooms: 2, occupied: 0, guest: 1, vacant: 1, maintenance: 1 });
    expect(floors[0].beds.map((b) => b.bedLabel)).toEqual(['102-A', '102-B', '110-A']);
    expect(floors[1]).toMatchObject({ rooms: 1, occupied: 1, guest: 0, vacant: 1, maintenance: 0 });
  });

  it('is empty for no beds', () => {
    expect(floorOccupancy([])).toEqual([]);
  });
});

describe('billing period helpers', () => {
  it('shifts across month and year boundaries', () => {
    expect(shiftPeriod('2026-11', 1)).toBe('2026-12');
    expect(shiftPeriod('2026-12', 1)).toBe('2027-01');
    expect(shiftPeriod('2027-01', -1)).toBe('2026-12');
    expect(shiftPeriod('2026-03', -15)).toBe('2024-12');
    expect(shiftPeriod('2028-02', 0)).toBe('2028-02');
  });

  it('labels a period as "Mon YYYY"', () => {
    expect(labelPeriod('2026-11')).toBe('Nov 2026');
    expect(labelPeriod('2027-01')).toBe('Jan 2027');
  });
});

describe('nextFreeRoomNumber (Add room / beds)', () => {
  it('numbers a fresh floor from 01', () => {
    const taken = new Set<string>();
    expect([1, 2, 3].map(() => nextFreeRoomNumber(1, taken))).toEqual(['101', '102', '103']);
  });

  it('skips rooms that already exist so new rooms are really added', () => {
    const taken = new Set(['101', '102', '104', '201']);
    expect(nextFreeRoomNumber(1, taken)).toBe('103');
    expect(nextFreeRoomNumber(1, taken)).toBe('105');
    expect(nextFreeRoomNumber(2, taken)).toBe('202');
    expect(taken.has('105')).toBe(true); // reserved for this run
  });

  it('handles double-digit floors and room counters', () => {
    const taken = new Set(Array.from({ length: 9 }, (_, i) => `30${i + 1}`));
    expect(nextFreeRoomNumber(3, taken)).toBe('310');
    expect(nextFreeRoomNumber(12, new Set())).toBe('1201');
  });
});

describe('bed edit validation', () => {
  it('parses rupees into integer paise', () => {
    expect(rentInputToPaise('8000')).toBe(800_000);
    expect(rentInputToPaise(' 8500.50 ')).toBe(850_050);
  });

  it('rejects blank, zero, negative, non-numeric and absurd rents', () => {
    for (const v of ['', '  ', '0', '-100', 'abc', '1e9', 'Infinity']) {
      expect(rentInputToPaise(v)).toBeNull();
    }
  });

  it('normalises bed names and enforces the length limit', () => {
    expect(normalizeBedLabel('  101 -  A ')).toBe('101 - A');
    expect(normalizeBedLabel('   ')).toBeNull();
    expect(normalizeBedLabel('x'.repeat(21))).toBeNull();
    expect(normalizeBedLabel('x'.repeat(20))).toBe('x'.repeat(20));
  });

  it('flags a name already used by another live bed in the same room only', () => {
    const a = bed({ id: 'a', bedLabel: '101-A' });
    const b = bed({ id: 'b', bedLabel: '101-B' });
    const otherRoom = bed({ id: 'c', roomNumber: '102', bedLabel: '102-A' });
    const deleted = bed({ id: 'd', bedLabel: '101-C', deletedAt: '2026-01-01' });
    const otherProperty = bed({ id: 'e', bedLabel: '101-D', propertyId: 'p2' });
    const beds = [a, b, otherRoom, deleted, otherProperty];
    expect(bedLabelTaken(beds, a, '101-b')).toBe(true);
    expect(bedLabelTaken(beds, a, '101-A')).toBe(false); // its own name
    expect(bedLabelTaken(beds, a, '102-A')).toBe(false); // other room
    expect(bedLabelTaken(beds, a, '101-C')).toBe(false); // removed bed
    expect(bedLabelTaken(beds, a, '101-D')).toBe(false); // other property
  });
});
