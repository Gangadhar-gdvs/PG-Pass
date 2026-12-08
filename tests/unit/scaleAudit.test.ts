import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { createFakeDb } from './helpers/fakeFirestore';

/**
 * Scale / Spark-plan audit, 8 Dec 2026 (docs/AUDIT-2026-12-08-SCALE.md).
 * Pure helpers + the soft-delete conversions, on the in-memory Firestore.
 */
const db = createFakeDb();
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));
vi.mock('@/lib/server/services/systemLogs.service', async (orig) => ({
  ...(await orig<typeof import('@/lib/server/services/systemLogs.service')>()),
  recordEvent: vi.fn(async () => {}),
  recordSystemLog: vi.fn(async () => null),
}));
vi.mock('@/lib/server/services/userNotifications.service', () => ({
  userNotificationsService: { createForUser: vi.fn(async () => {}) },
}));
vi.mock('@/lib/server/storage/provider', () => ({
  storageProvider: { deleteObject: vi.fn(async () => {}), headObject: vi.fn(), mintPresignedPut: vi.fn() },
}));

const { TtlCache } = await import('@/lib/server/cache/ttlCache');
const { clientLogDocId } = await import('@/lib/server/services/systemLogs.service');
const { isQuotaExhausted } = await import('@/lib/server/api/withErrorHandler');
const { isPubliclyVisible } = await import('@/lib/server/services/discovery.service');
const { clientIp } = await import('@/lib/server/api/withRateLimit');
const { shouldSendReport } = await import('@/lib/client/logger');
const { rentService } = await import('@/lib/server/services/rent.service');
const { photosService } = await import('@/lib/server/services/photos.service');
const { storageProvider } = await import('@/lib/server/storage/provider');
const { hashUtr } = await import('@/lib/server/security/tokens');

beforeEach(() => db.reset());

describe('S11 bounded TTL cache', () => {
  it('expires entries and never grows past its cap (oldest evicted first)', () => {
    const c = new TtlCache<number>(1000, 3);
    c.set('a', 1, 0);
    c.set('b', 2, 0);
    c.set('c', 3, 0);
    c.set('a', 11, 0); // refresh moves 'a' to the back
    c.set('d', 4, 0);
    expect(c.size).toBe(3);
    expect(c.get('b', 1)).toBeUndefined(); // oldest evicted
    expect(c.get('a', 1)).toBe(11);
    expect(c.get('a', 1000)).toBeUndefined(); // expired
  });
});

describe('S10 client error folding', () => {
  it('the same error in the same hour maps to one doc; another hour or message does not', () => {
    const e = { level: 'error' as const, message: 'boom', code: 'X', route: '/dashboard' };
    const t = Date.UTC(2026, 11, 8, 10, 5);
    expect(clientLogDocId(e, t)).toBe(clientLogDocId(e, t + 50 * 60_000));
    expect(clientLogDocId(e, t)).not.toBe(clientLogDocId(e, t + 60 * 60_000));
    expect(clientLogDocId({ ...e, message: 'other' }, t)).not.toBe(clientLogDocId(e, t));
    expect(clientLogDocId(e, t)).toMatch(/^client_[0-9a-f]{24}_2026120810$/);
  });

  it('a browser sends one report per error per 10 minutes, and at most 20 per page', () => {
    const t = 1_000_000;
    expect(shouldSendReport('k1', t)).toBe(true);
    expect(shouldSendReport('k1', t + 1000)).toBe(false);
    expect(shouldSendReport('k1', t + 10 * 60_000)).toBe(true);
    let sent = 2;
    for (let i = 0; i < 40; i++) if (shouldSendReport(`n${i}`, t)) sent++;
    expect(sent).toBe(20);
  });
});

describe('S13 Spark quota exhaustion', () => {
  it('recognises Firestore RESOURCE_EXHAUSTED in its gRPC and client forms only', () => {
    expect(isQuotaExhausted({ code: 8, message: '8 RESOURCE_EXHAUSTED: Quota exceeded.' })).toBe(true);
    expect(isQuotaExhausted({ code: 'resource-exhausted' })).toBe(true);
    expect(isQuotaExhausted(new Error('RESOURCE_EXHAUSTED: quota'))).toBe(true);
    expect(isQuotaExhausted(new Error('permission denied'))).toBe(false);
    expect(isQuotaExhausted(null)).toBe(false);
  });
});

describe('S8 suspended PGs leave public discovery', () => {
  it('listed + not hidden + owner not suspended', () => {
    expect(isPubliclyVisible({ isListed: true })).toBe(true);
    expect(isPubliclyVisible({ isListed: false })).toBe(false);
    expect(isPubliclyVisible({ isListed: true, features: { discovery: false } })).toBe(false);
    expect(isPubliclyVisible({ isListed: true, ownerSuspended: true })).toBe(false);
    expect(isPubliclyVisible({ isListed: true, ownerSuspended: false })).toBe(true);
    expect(isPubliclyVisible(undefined)).toBe(false);
  });
});

describe('S9 client IP for rate limits', () => {
  it('prefers the platform-set headers over a spoofable x-forwarded-for chain', () => {
    const h = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });
    expect(clientIp(h({ 'x-forwarded-for': '6.6.6.6, 1.2.3.4', 'x-real-ip': '1.2.3.4' }))).toBe('1.2.3.4');
    expect(clientIp(h({ 'x-vercel-forwarded-for': '9.9.9.9' }))).toBe('9.9.9.9');
    expect(clientIp(h({ 'x-forwarded-for': '5.5.5.5, 10.0.0.1' }))).toBe('5.5.5.5');
    expect(clientIp(h({}))).toBe('127.0.0.1');
  });
});

describe('soft delete instead of hard delete', () => {
  it('a rejected UTR claim is released, not deleted — it can be claimed again and the old claim stays on record', async () => {
    db.seed('rent_records', 'r1', { ownerId: 'o1', tenantId: 't1', status: 'pending', amountDuePaise: 500000, amountPaidPaise: 0 });
    await rentService.claimPayment({ rentRecordId: 'r1', ownerId: 'o1', tenantId: 't1', normalizedUtr: '123456789012' });
    await expect(
      rentService.claimPayment({ rentRecordId: 'r1', ownerId: 'o1', tenantId: 't1', normalizedUtr: '123456789012' })
    ).rejects.toThrow(/already been claimed/);

    await rentService.rejectClaim('o1', 'r1', 'Not received');
    const id = hashUtr('o1', '123456789012');
    expect(db.read('utr_claims', id)).toMatchObject({ rentRecordId: 'r1', releasedReason: 'Not received' });

    await rentService.claimPayment({ rentRecordId: 'r1', ownerId: 'o1', tenantId: 't1', normalizedUtr: '123456789012' });
    const ledger = db.read('utr_claims', id)!;
    expect(ledger.releasedAt).toBeUndefined();
    expect(ledger.history).toHaveLength(1);
    expect((ledger.history as Array<{ releasedReason: string }>)[0].releasedReason).toBe('Not received');
  });

  it('removing a resident photo keeps the record and file; it only leaves the list', async () => {
    db.seed('movein_photos', 'p1', { ownerId: 'o1', tenantId: 't1', photoType: 'payment_proof', objectKey: 'k1', createdAt: Timestamp.now() });
    await photosService.deletePhoto('p1', 'o1');
    expect(db.read('movein_photos', 'p1')).toMatchObject({ deletedBy: 'o1' });
    expect(storageProvider.deleteObject).not.toHaveBeenCalled();
    expect(await photosService.listTenantPhotos('o1', 't1')).toEqual([]);
    await expect(photosService.deletePhoto('p1', 'o1')).rejects.toThrow(/not found/);
  });

  it('removing a gallery photo hides it publicly, frees its slot, keeps record and file', async () => {
    db.seed('properties', 'o1', { ownerId: 'o1', coverPhotoUrl: 'https://cdn/a' });
    db.seed('property_photos', 'a', { id: 'a', ownerId: 'o1', propertyId: 'o1', publicUrl: 'https://cdn/a', objectKey: 'ka', createdAt: Timestamp.now() });
    db.seed('property_photos', 'b', { id: 'b', ownerId: 'o1', propertyId: 'o1', publicUrl: 'https://cdn/b', objectKey: 'kb', createdAt: Timestamp.now() });
    await photosService.deletePropertyPhoto('a', 'o1');
    expect(db.read('property_photos', 'a')).toMatchObject({ removed: true, deletedBy: 'o1' });
    expect(storageProvider.deleteObject).not.toHaveBeenCalled();
    expect((await photosService.listPropertyPhotos('o1')).map((p) => p.id)).toEqual(['b']);
    expect(db.read('properties', 'o1')?.coverPhotoUrl).toBe('https://cdn/b');
  });
});

describe('S7 public search keys', async () => {
  const { buildSearchKeys, normalizeCityKey, searchWords } = await import('@/lib/searchKeys');
  it('city matches any spelling case; words match by prefix; non-Latin names work', () => {
    expect(normalizeCityKey('  BENGALURU  ')).toBe('bengaluru');
    expect(normalizeCityKey('New   Delhi')).toBe('new delhi');
    const keys = buildSearchKeys({ pgName: 'Green Valley PG', area: 'Koramangala 5th Block', city: 'Bengaluru' });
    for (const k of ['kora', 'koramangala', 'green', 'gr', 'pg', '5th', 'beng']) expect(keys).toContain(k);
    expect(keys).not.toContain('k'); // 1-letter prefixes would match everything
    // Indic vowel signs are marks (\p{M}), not letters — words must not split on them.
    expect(searchWords('श्री साई पीजी')).toEqual(['श्री', 'साई', 'पीजी']);
    expect(searchWords('  Kora-mangala  ')).toEqual(['kora', 'mangala']);
  });
});

describe('S6 bounded fan-out pool', async () => {
  const { runPool } = await import('@/lib/server/jobs/pool');
  it('never runs more than `concurrency` at once, survives failures, stops when time is up', async () => {
    let inFlight = 0;
    let peak = 0;
    const res = await runPool(Array.from({ length: 25 }, (_, i) => i), 4, async (i) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      if (i % 5 === 0) throw new Error('send failed');
    });
    expect(peak).toBeLessThanOrEqual(4);
    expect(res).toEqual({ started: 25, failed: 5 });
    let calls = 0;
    const cut = await runPool([1, 2, 3, 4, 5], 1, async () => void calls++, () => calls < 2);
    expect(cut.started).toBe(2);
  });
});
