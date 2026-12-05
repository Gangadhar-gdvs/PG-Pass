import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { Timestamp } from 'firebase-admin/firestore';
import { createFakeDb } from './helpers/fakeFirestore';

/**
 * Retention (decision 5 Dec 2026): a resident's private photos are deleted when
 * their record is permanently removed — 365 days after the owner deleted it.
 * File first, then record; a failed file delete keeps the resident for a retry.
 */
const db = createFakeDb();
const deleted: string[] = [];
let failKey: string | null = null;
vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: db, adminAuth: {} }));
vi.mock('@/lib/server/storage/provider', () => {
  const p = {
    deleteObject: async (_bucket: string, key: string) => {
      if (key === failKey) throw new Error('B2 unavailable');
      deleted.push(key);
    },
  };
  return { storageProvider: p, default: p };
});
vi.mock('@/lib/server/services/systemLogs.service', () => ({ recordEvent: async () => {}, recordSystemLog: async () => null }));

const { POST } = await import('@/app/api/cron/cleanup/route');
const call = () =>
  POST(new NextRequest('http://localhost/api/cron/cleanup', { method: 'POST', headers: { authorization: `Bearer ${process.env.CRON_SECRET || 'dev-cron-secret'}` } }));

const DAY = 86_400_000;
beforeEach(() => {
  db.reset();
  deleted.length = 0;
  failKey = null;
  db.seed('tenants', 'old', { ownerId: 'o1', deletedAt: Timestamp.fromMillis(Date.now() - 400 * DAY) });
  db.seed('tenants', 'recent', { ownerId: 'o1', deletedAt: Timestamp.fromMillis(Date.now() - 30 * DAY) });
  db.seed('tenants', 'living', { ownerId: 'o1', deletedAt: null });
  db.seed('movein_photos', 'p1', { ownerId: 'o1', tenantId: 'old', objectKey: 'movein/o1/old-1.webp' });
  db.seed('movein_photos', 'p2', { ownerId: 'o1', tenantId: 'old', objectKey: 'proof/o1/old-utr.webp' });
  db.seed('movein_photos', 'p3', { ownerId: 'o1', tenantId: 'recent', objectKey: 'movein/o1/recent.webp' });
  db.seed('movein_photos', 'p4', { ownerId: 'o1', tenantId: 'living', objectKey: 'movein/o1/living.webp' });
});

describe('cleanup: photos go with the resident record', () => {
  it('purges a resident deleted 365+ days ago together with all their photos', async () => {
    const res = await call();
    const body = await res.json();
    expect(body).toMatchObject({ purgedTenants: 1, purgedPhotos: 2, photoRetries: 0 });
    expect(db.read('tenants', 'old')).toBeUndefined();
    expect(db.read('movein_photos', 'p1')).toBeUndefined();
    expect(deleted.sort()).toEqual(['movein/o1/old-1.webp', 'proof/o1/old-utr.webp']);
    // recently deleted + living residents keep everything
    expect(db.read('tenants', 'recent')).toBeTruthy();
    expect(db.read('movein_photos', 'p3')).toBeTruthy();
    expect(db.read('movein_photos', 'p4')).toBeTruthy();
  });

  it('a failed file delete keeps the resident (and that photo record) for tomorrow', async () => {
    failKey = 'proof/o1/old-utr.webp';
    const body = await (await call()).json();
    expect(body).toMatchObject({ purgedTenants: 0, purgedPhotos: 1, photoRetries: 1 });
    expect(db.read('tenants', 'old')).toBeTruthy();
    expect(db.read('movein_photos', 'p2')).toBeTruthy();
    failKey = null;
    expect(await (await call()).json()).toMatchObject({ purgedTenants: 1, purgedPhotos: 1 });
  });
});
