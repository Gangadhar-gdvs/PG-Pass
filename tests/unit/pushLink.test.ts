import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: {}, adminAuth: {} }));

/** FCM needs an absolute HTTPS click link; relative links made sends fail. */
describe('push click link', () => {
  const original = process.env.NEXT_PUBLIC_APP_URL;
  afterEach(() => {
    process.env.NEXT_PUBLIC_APP_URL = original;
  });

  it('turns an app path into an absolute HTTPS URL', async () => {
    const { clickLink } = await import('@/lib/server/services/push.service');
    process.env.NEXT_PUBLIC_APP_URL = 'https://pgpass.in/';
    expect(clickLink('/billing')).toBe('https://pgpass.in/billing');
    expect(clickLink('/resident/tenancy/t1?x=1')).toBe('https://pgpass.in/resident/tenancy/t1?x=1');
    expect(clickLink(undefined)).toBe('https://pgpass.in/');
  });

  it('never points off-site and is omitted without HTTPS (local dev)', async () => {
    const { clickLink } = await import('@/lib/server/services/push.service');
    process.env.NEXT_PUBLIC_APP_URL = 'https://pgpass.in';
    expect(clickLink('//evil.example/x')).toBe('https://pgpass.in/');
    expect(clickLink('https://evil.example')).toBe('https://pgpass.in/');
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:5000';
    expect(clickLink('/billing')).toBeUndefined();
  });
});
