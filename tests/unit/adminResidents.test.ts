import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createFakeDb } from './helpers/fakeFirestore';

const fakeDb = createFakeDb();

/**
 * Local query fake (see adminOverviewTotals.test.ts): `__name__` ordering +
 * `startAfter`, range filters on `name`, and `getAll(...refs, { fieldMask })`.
 * Logs every query so tests can assert the index-free query shapes.
 */
type Filter = { field: string; op: string; value: unknown };
const log: Array<{ col: string; filters: Filter[]; order: string; kind: string }> = [];
let getAllCalls: Array<{ cols: string[]; opts: unknown }> = [];

function matchFilter(d: Record<string, unknown>, f: Filter): boolean {
  if (!(f.field in d)) return false;
  const v = d[f.field] as string | number;
  const w = f.value as string | number;
  if (f.op === '==') return v === w;
  if (f.op === '>=') return v >= w;
  if (f.op === '<') return v < w;
  throw new Error(`unsupported op ${f.op}`);
}

function wrapQuery(col: string, filters: Filter[] = [], max: number | null = null, after?: string, order = '__name__') {
  const exec = () => {
    let entries = Array.from(fakeDb.col(col).entries())
      .filter(([, d]) => filters.every((f) => matchFilter(d, f)))
      .sort((a, b) =>
        order === '__name__' ? a[0].localeCompare(b[0]) : String(a[1][order]).localeCompare(String(b[1][order]))
      );
    if (after) {
      const idx = entries.findIndex(([id]) => id === after);
      entries = idx >= 0 ? entries.slice(idx + 1) : entries;
    }
    if (max !== null) entries = entries.slice(0, max);
    return entries.map(([id, data]) => ({ id, exists: true, data: () => ({ ...data }) }));
  };
  return {
    where: (field: string, op: string, value: unknown) => wrapQuery(col, [...filters, { field, op, value }], max, after, order),
    orderBy: (field: string) => wrapQuery(col, filters, max, after, field),
    limit: (n: number) => wrapQuery(col, filters, n, after, order),
    startAfter: (id: string) => wrapQuery(col, filters, max, id, order),
    get: async () => {
      log.push({ col, filters, order, kind: 'get' });
      const docs = exec();
      return { docs, empty: docs.length === 0, size: docs.length };
    },
  };
}

vi.mock('@/lib/server/firebase-admin', () => ({
  adminDb: {
    collection: (name: string) => ({
      ...wrapQuery(name),
      doc: (id: string) => fakeDb.collection(name).doc(id),
    }),
    getAll: async (...args: Array<{ collectionName?: string; snapshot?: () => unknown }>) => {
      const refs = args.filter((a) => typeof a.snapshot === 'function');
      const opts = args.find((a) => typeof a.snapshot !== 'function');
      getAllCalls.push({ cols: refs.map((r) => r.collectionName as string), opts });
      return refs.map((r) => r.snapshot!());
    },
  },
}));

async function load() {
  return import('@/lib/server/services/adminResidents.service');
}

function seedPlatform() {
  fakeDb.seed('owners', 'own-a', { pgName: 'Lotus Stay' });
  fakeDb.seed('owners', 'own-b', { pgName: 'Green Valley' });
  fakeDb.seed('properties', 'prop-b2', { pgName: 'Green Valley Annex', ownerId: 'own-b' });
  const base = { deletedAt: null, moveInDate: '2026-01-10', token: 'raw-portal-token', phoneLast4: '0000' };
  fakeDb.seed('tenants', 't01', { ...base, ownerId: 'own-a', propertyId: 'own-a', name: 'Riya Sharma', phone: '9876543210', roomNumber: '101', bedLabel: '101-A' });
  fakeDb.seed('tenants', 't02', { ...base, ownerId: 'own-a', name: 'Kiran Rao', phone: '9000011111', moveOutDate: '2026-06-30', accountStatus: 'suspended' });
  fakeDb.seed('tenants', 't03', { ...base, ownerId: 'own-b', propertyId: 'prop-b2', name: 'riyaz khan', phone: '9000022222', deletedAt: '2026-05-01' });
  fakeDb.seed('tenants', 't04', { ...base, ownerId: 'own-b', name: 'Divya Nair', phone: '9876543210' });
  fakeDb.seed('tenants', 't05', { ...base, ownerId: 'own-gone', name: 'Orphan', phone: '9111111111' });
}

describe('adminResidents.parseResidentQuery', () => {
  it('classifies empty / name / phone input and rejects partial numbers', async () => {
    const { parseResidentQuery } = await load();
    expect(parseResidentQuery('')).toEqual({ mode: 'browse' });
    expect(parseResidentQuery('  riya ')).toEqual({ mode: 'name', name: 'riya' });
    expect(parseResidentQuery('+91 98765 43210')).toEqual({ mode: 'phone', phone: '9876543210' });
    expect(parseResidentQuery('09876543210')).toEqual({ mode: 'phone', phone: '9876543210' });
    expect(() => parseResidentQuery('98765')).toThrow(/10-digit/);
    expect(() => parseResidentQuery('r')).toThrow(/2 letters/);
  });
});

describe('adminResidents.listAdminResidents', () => {
  beforeEach(() => {
    fakeDb.reset();
    log.length = 0;
    getAllCalls = [];
    seedPlatform();
  });

  it('browses with __name__ cursor pagination and returns an explicit DTO (no token / phoneLast4 / phone)', async () => {
    const { listAdminResidents } = await load();
    const page1 = await listAdminResidents({ pageSize: 2 });
    expect(page1.mode).toBe('browse');
    expect(page1.residents.map((r) => r.id)).toEqual(['t01', 't02']);
    expect(page1.nextCursor).toBe('t02');

    const row = page1.residents[0];
    expect(Object.keys(row).sort()).toEqual(
      [
        'accountStatus',
        'bedLabel',
        'id',
        'moveInDate',
        'moveOutDate',
        'name',
        'ownerId',
        'pgName',
        'phoneMasked',
        'propertyName',
        'roomNumber',
        'status',
      ].sort()
    );
    expect(row).toMatchObject({ pgName: 'Lotus Stay', propertyName: '', status: 'current', accountStatus: 'active' });
    expect(row.phoneMasked).toBe('9876••••••');
    const json = JSON.stringify(page1);
    expect(json).not.toContain('raw-portal-token');
    expect(json).not.toContain('phoneLast4');
    expect(json).not.toContain('3210');

    const page2 = await listAdminResidents({ pageSize: 2, cursor: page1.nextCursor });
    expect(page2.residents.map((r) => r.id)).toEqual(['t03', 't04']);
    const page3 = await listAdminResidents({ pageSize: 2, cursor: page2.nextCursor });
    expect(page3.residents.map((r) => r.id)).toEqual(['t05']);
    expect(page3.nextCursor).toBeNull();
    // Unknown owner → empty PG name, never a crash.
    expect(page3.residents[0].pgName).toBe('');

    // Every browse query is plain `__name__` order — no composite index needed.
    expect(log.every((q) => q.order === '__name__')).toBe(true);
  });

  it('maps status (current / moved out / deleted) and filters by it', async () => {
    const { listAdminResidents } = await load();
    const all = await listAdminResidents({ pageSize: 50 });
    const statusById = Object.fromEntries(all.residents.map((r) => [r.id, r.status]));
    expect(statusById).toMatchObject({ t01: 'current', t02: 'moved_out', t03: 'deleted', t04: 'current' });

    const moved = await listAdminResidents({ status: 'moved_out' });
    expect(moved.residents.map((r) => r.id)).toEqual(['t02']);
    expect(moved.residents[0].accountStatus).toBe('suspended');
    // moved_out narrows server-side on deletedAt == null (single-field equality).
    expect(log.at(-1)?.filters).toEqual([{ field: 'deletedAt', op: '==', value: null }]);

    const deleted = await listAdminResidents({ status: 'deleted' });
    expect(deleted.residents.map((r) => r.id)).toEqual(['t03']);
    expect(deleted.residents[0].propertyName).toBe('Green Valley Annex');
  });

  it('searches by exact 10-digit phone across PGs with a single equality query', async () => {
    const { listAdminResidents } = await load();
    const res = await listAdminResidents({ query: '98765 43210' });
    expect(res.mode).toBe('phone');
    expect(res.residents.map((r) => [r.id, r.pgName])).toEqual([
      ['t01', 'Lotus Stay'],
      ['t04', 'Green Valley'],
    ]);
    expect(log).toHaveLength(1);
    expect(log[0].filters).toEqual([{ field: 'phone', op: '==', value: '9876543210' }]);
  });

  it('searches names by prefix, case-insensitively, and resolves PG names in one batched getAll per collection', async () => {
    const { listAdminResidents } = await load();
    const res = await listAdminResidents({ query: 'riya' });
    expect(res.mode).toBe('name');
    expect(res.residents.map((r) => r.id).sort()).toEqual(['t01', 't03']);
    expect(res.nextCursor).toBeNull();

    const filtered = await listAdminResidents({ query: 'RIYA', status: 'current' });
    expect(filtered.residents.map((r) => r.id)).toEqual(['t01']);

    // One getAll for owners (+ one for secondary properties), with a field mask.
    const first = getAllCalls.slice(0, 2);
    expect(first.map((c) => c.cols[0]).sort()).toEqual(['owners', 'properties']);
    expect(first.every((c) => JSON.stringify(c.opts) === JSON.stringify({ fieldMask: ['pgName'] }))).toBe(true);
  });
});
