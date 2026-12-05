import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import path from 'path';
import { PANEL_COOKIE_NAMES } from '@/lib/constants/limits';

const mocks = vi.hoisted(() => ({
  getProfile: vi.fn(),
  listBeds: vi.fn(),
  listTenants: vi.fn(),
  listRentRecords: vi.fn(),
  getOwnerSummary: vi.fn(),
}));

vi.mock('@/lib/server/firebase-admin', async () => {
  const { createFakeDb } = await import('./helpers/fakeFirestore');
  const fakeDb = createFakeDb();

  const decodeCookie = (cookie: string) => {
    const [, uid, role] = cookie.split(':');
    if (!uid || !role) throw new Error('Invalid cookie');
    return { uid, role };
  };

  return {
    adminDb: fakeDb,
    adminAuth: {
      verifySessionCookie: async (cookie: string) => decodeCookie(cookie),
    },
  };
});

vi.mock('@/lib/server/services/owners.service', () => ({
  // The route serves the client-safe profile DTO; same mock drives both.
  ownersService: { getProfile: mocks.getProfile, getClientProfile: mocks.getProfile },
}));

vi.mock('@/lib/server/services/beds.service', () => ({
  bedsService: { listBeds: mocks.listBeds },
  redactBedResidents: <T,>(beds: T[]) => beds,
}));

vi.mock('@/lib/server/services/tenants.service', () => ({
  tenantsService: { listTenants: mocks.listTenants },
}));

vi.mock('@/lib/server/services/rent.service', () => ({
  rentService: { listRentRecords: mocks.listRentRecords },
}));

vi.mock('@/lib/server/services/summary.service', () => ({
  summaryService: { getOwnerSummary: mocks.getOwnerSummary },
}));

vi.mock('@/lib/server/services/systemLogs.service', () => ({
  recordSystemLog: vi.fn(async () => null),
  recordEvent: vi.fn(async () => {}),
}));

function makeBootstrapRequest(cookie?: string): NextRequest {
  const req = new NextRequest('http://localhost/api/owners/bootstrap', { method: 'GET' });
  if (cookie) {
    req.cookies.set(PANEL_COOKIE_NAMES.owner.session, cookie);
  }
  return req;
}

describe('GET /api/owners/bootstrap', () => {
  let GET: (req: NextRequest) => Promise<Response>;

  beforeAll(async () => {
    ({ GET } = await import('@/app/api/owners/bootstrap/route'));
  }, 15_000);

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getProfile.mockResolvedValue({ id: 'owner-1', pgName: 'Test PG' });
    mocks.listBeds.mockResolvedValue([{ id: 'bed-1' }]);
    mocks.listTenants.mockResolvedValue([{ id: 'tenant-1' }]);
    mocks.listRentRecords.mockResolvedValue([{ id: 'rent-1' }]);
    mocks.getOwnerSummary.mockResolvedValue({ totalBeds: 1 });
  });

  it('returns all bootstrap data and private no-store cache headers on success', async () => {
    const res = await GET(makeBootstrapRequest('cookie:owner-1:owner'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await res.json();
    expect(body.profile).toEqual({ id: 'owner-1', pgName: 'Test PG' });
    expect(body.beds).toEqual([{ id: 'bed-1' }]);
    expect(body.tenants).toEqual([{ id: 'tenant-1' }]);
    expect(body.rentRecords).toEqual([{ id: 'rent-1' }]);
    expect(body.summary).toEqual({ totalBeds: 1 });
  });

  it('degrades cleanly when composite-indexed list queries fail instead of 500ing', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.listBeds.mockRejectedValue(new Error('9 FAILED_PRECONDITION: The query requires an index'));
    mocks.listTenants.mockRejectedValue(new Error('9 FAILED_PRECONDITION: The query requires an index'));
    mocks.listRentRecords.mockRejectedValue(new Error('9 FAILED_PRECONDITION: The query requires an index'));
    mocks.getOwnerSummary.mockRejectedValue(new Error('9 FAILED_PRECONDITION: The query requires an index'));

    const res = await GET(makeBootstrapRequest('cookie:owner-1:owner'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.profile).toEqual({ id: 'owner-1', pgName: 'Test PG' });
    expect(body.beds).toBeUndefined();
    expect(body.tenants).toBeUndefined();
    expect(body.rentRecords).toBeUndefined();
    expect(body.summary).toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(3);
    warnSpy.mockRestore();
  });

  it('rejects unauthenticated requests with 401 and wrong role with 403', async () => {
    const unauthed = await GET(makeBootstrapRequest());
    expect(unauthed.status).toBe(401);

    const forbidden = await GET(makeBootstrapRequest('cookie:res-1:resident'));
    expect(forbidden.status).toBe(403);
  });

  it('still returns 500 when the core owner profile lookup itself fails', async () => {
    mocks.getProfile.mockRejectedValue(new Error('Firestore unavailable'));
    const res = await GET(makeBootstrapRequest('cookie:owner-1:owner'));
    expect(res.status).toBe(500);
  });
});

describe('CSP B2 bucket origins & Firestore composite indexes', () => {
  it('allows both path-style and virtual-hosted B2 presigned origins in CSP', async () => {
    vi.resetModules();
    vi.stubEnv('B2_S3_HOST', 's3.eu-central-003.backblazeb2.com');
    vi.stubEnv('B2_BUCKET', 'pgpass-media-stage');

    const { buildCsp } = await import('@/lib/server/security/csp');
    const csp = buildCsp('nonce-123');
    expect(csp).toContain('https://s3.eu-central-003.backblazeb2.com');
    expect(csp).toContain('https://pgpass-media-stage.s3.eu-central-003.backblazeb2.com');

    vi.unstubAllEnvs();
  });

  it('includes tenants(ownerId, createdAt DESC) and beds sum(monthlyRent) indexes in firestore.indexes.json', () => {
    const raw = fs.readFileSync(path.join(process.cwd(), 'firestore.indexes.json'), 'utf-8');
    const parsed = JSON.parse(raw) as {
      indexes: Array<{ collectionGroup: string; fields: Array<{ fieldPath: string; order: string }> }>;
    };

    const hasIndex = (col: string, expected: Array<[string, string]>) =>
      parsed.indexes.some(
        (ix) =>
          ix.collectionGroup === col &&
          ix.fields.length === expected.length &&
          ix.fields.every((f, idx) => f.fieldPath === expected[idx][0] && f.order === expected[idx][1])
      );

    expect(
      hasIndex('tenants', [
        ['ownerId', 'ASCENDING'],
        ['createdAt', 'DESCENDING'],
      ])
    ).toBe(true);
    expect(
      hasIndex('beds', [
        ['ownerId', 'ASCENDING'],
        ['deletedAt', 'ASCENDING'],
        ['monthlyRent', 'ASCENDING'],
      ])
    ).toBe(true);
    expect(
      hasIndex('beds', [
        ['ownerId', 'ASCENDING'],
        ['deletedAt', 'ASCENDING'],
        ['status', 'ASCENDING'],
        ['monthlyRent', 'ASCENDING'],
      ])
    ).toBe(true);
  });
});
