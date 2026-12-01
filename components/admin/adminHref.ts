import { getTabSlot, withSlotParam } from '@/lib/client/tabSession';
import type { AdminSection } from './adminTypes';

/**
 * Admin console links that work on BOTH hosts:
 *  - main host (path-based):  the console lives under `/admin/*`;
 *  - admin host (`ADMIN_HOST`): `proxy.ts` rewrites `/x` → `/admin/x`, so the
 *    URL bar shows `/pgs` and links must NOT carry the `/admin` prefix.
 *
 * Decided from the current URL: if it starts with `/admin` we're path-based.
 * Client-only (the console renders after the admin session check, never during
 * SSR); on the server it falls back to the `/admin` form.
 *
 * A tab using a secondary admin account (slot 1..3) keeps its `?pgp_u=<slot>`
 * so links opened in a new tab stay on the same account.
 */
export function isPathBasedAdmin(pathname?: string): boolean {
  const p = pathname ?? (typeof window === 'undefined' ? '/admin' : window.location.pathname);
  return p === '/admin' || p.startsWith('/admin/');
}

/** Strip a leading `/admin` so `/admin/pgs` and `/pgs` both become `/pgs` (root → `/`). */
export function adminSubpath(pathname: string): string {
  const p = isPathBasedAdmin(pathname) ? pathname.slice('/admin'.length) : pathname;
  return p === '' ? '/' : p;
}

/** `adminHref('/pgs')` → `/admin/pgs` on the main host, `/pgs` on the admin host. */
export function adminHref(path = '/'): string {
  let clean = path.startsWith('/') ? path : `/${path}`;
  // Accept already-prefixed paths too.
  if (clean === '/admin' || clean.startsWith('/admin/') || clean.startsWith('/admin?')) {
    clean = clean.slice('/admin'.length) || '/';
    if (clean.startsWith('?')) clean = `/${clean}`;
  }
  let href = clean;
  if (isPathBasedAdmin()) {
    href = clean === '/' ? '/admin' : clean.startsWith('/?') ? `/admin${clean.slice(1)}` : `/admin${clean}`;
  }
  const slot = typeof window === 'undefined' ? null : getTabSlot('admin');
  return slot && slot > 0 ? withSlotParam(href, slot) : href;
}

/** Which console section a pathname belongs to (works with or without `/admin`). */
export function adminSectionOf(pathname: string): AdminSection {
  const seg = adminSubpath(pathname).split('/')[1] || '';
  switch (seg) {
    case 'pgs':
      return 'pgs';
    case 'residents':
      return 'residents';
    case 'upgrades':
      return 'upgrades';
    case 'logs':
      return 'logs';
    case 'support':
      return 'support';
    case 'admins':
      return 'admins';
    default:
      return 'overview';
  }
}
