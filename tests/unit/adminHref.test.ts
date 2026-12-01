import { describe, it, expect, afterEach, vi } from 'vitest';
import { adminHref, adminSectionOf, adminSubpath, isPathBasedAdmin } from '@/components/admin/adminHref';
import { adminNavFor } from '@/components/admin/adminNav';

/**
 * Admin links must work on both hosts: under `/admin/*` on the main host, and
 * at the root on the admin host (proxy.ts rewrites `/x` → `/admin/x`).
 */
function at(pathname: string, search = '') {
  const store = new Map<string, string>();
  vi.stubGlobal('window', { location: { pathname, search, origin: 'https://admin.example.test' } });
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('adminHref', () => {
  it('falls back to the /admin form when there is no window (SSR)', () => {
    expect(adminHref('/pgs')).toBe('/admin/pgs');
    expect(adminHref('/')).toBe('/admin');
  });

  it('keeps the /admin prefix on the main host (path-based console)', () => {
    at('/admin/residents');
    expect(isPathBasedAdmin()).toBe(true);
    expect(adminHref('/pgs')).toBe('/admin/pgs');
    expect(adminHref('/')).toBe('/admin');
    expect(adminHref('/pgs/owner-1')).toBe('/admin/pgs/owner-1');
    expect(adminHref('/pgs?status=setup')).toBe('/admin/pgs?status=setup');
    expect(adminHref('/admin/logs')).toBe('/admin/logs');
    at('/admin');
    expect(adminHref('pgs')).toBe('/admin/pgs');
  });

  it('drops the prefix on the admin host, where the URL bar shows /pgs', () => {
    at('/residents');
    expect(isPathBasedAdmin()).toBe(false);
    expect(adminHref('/pgs')).toBe('/pgs');
    expect(adminHref('/')).toBe('/');
    expect(adminHref('/admin/logs')).toBe('/logs');
    expect(adminHref('/admin')).toBe('/');
    at('/');
    expect(adminHref('/pgs/abc')).toBe('/pgs/abc');
  });

  it('carries a secondary admin slot (?pgp_u) so new-tab links stay on the same account', () => {
    at('/admin/pgs', '?pgp_u=2');
    expect(adminHref('/residents')).toBe('/admin/residents?pgp_u=2');
    expect(adminHref('/pgs?status=setup')).toBe('/admin/pgs?status=setup&pgp_u=2');
    at('/admin/pgs', '?pgp_u=0');
    expect(adminHref('/residents')).toBe('/admin/residents');
  });
});

describe('adminSectionOf / adminSubpath', () => {
  it('maps both host forms to the same section', () => {
    expect(adminSectionOf('/admin')).toBe('overview');
    expect(adminSectionOf('/')).toBe('overview');
    expect(adminSectionOf('/admin/pgs/owner-1')).toBe('pgs');
    expect(adminSectionOf('/pgs/owner-1')).toBe('pgs');
    expect(adminSectionOf('/residents')).toBe('residents');
    expect(adminSectionOf('/admin/admins')).toBe('admins');
    expect(adminSubpath('/admin')).toBe('/');
    expect(adminSubpath('/admin/logs')).toBe('/logs');
    expect(adminSubpath('/logs')).toBe('/logs');
  });
});

describe('adminNavFor — nav is gated per permission', () => {
  it('a super admin sees every page, including Admins', () => {
    expect(adminNavFor({ adminRole: 'super', permissions: [] }).map((i) => i.id)).toEqual([
      'overview',
      'pgs',
      'residents',
      'upgrades',
      'logs',
      'support',
      'admins',
    ]);
  });

  it('a staff admin sees only granted pages and never Admins', () => {
    const ids = adminNavFor({ adminRole: 'staff', permissions: ['support.manage', 'logs.view'] }).map((i) => i.id);
    expect(ids).toEqual(['logs', 'support']);
    const viewer = adminNavFor({ adminRole: 'staff', permissions: ['platform.view', 'admins.manage'] }).map((i) => i.id);
    expect(viewer).toEqual(['overview', 'pgs', 'residents']);
  });

  it('nothing before permissions load, and badge counts only when > 0', () => {
    expect(adminNavFor(null)).toEqual([]);
    const nav = adminNavFor({ adminRole: 'super', permissions: [] }, { upgrades: 3, logs: 0 });
    expect(nav.find((i) => i.id === 'upgrades')).toMatchObject({ count: 3, countTone: 'brand' });
    expect(nav.find((i) => i.id === 'logs')?.count).toBeUndefined();
  });
});
