import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  PANEL_SLOTS,
  PANEL_SLOT_QUERY_PARAM,
  getPanelCookieNames,
  parsePanelSlot,
} from './lib/constants/limits';
import { buildCsp } from './lib/server/security/csp';
import crypto from 'crypto';

// NOTE: `/admin` is intentionally NOT listed. The admin console renders its own
// self-contained admin login form (claim-gated), so it must stay reachable when
// signed out — redirecting it to the owner `/login` is wrong (that was the
// "Master Admin link opens the normal login" bug).
const PROTECTED_PREFIXES = [
  // Every owner-console page (a signed-out deep link → /login?from=<page>, so
  // after sign-in the user lands where they were going, e.g. from a push).
  '/dashboard',
  '/beds',
  '/tenants',
  '/requests',
  '/guests',
  '/analytics',
  '/reports',
  '/maintenance',
  '/expenses',
  '/utilities',
  '/inventory',
  '/tasks',
  '/visitors',
  '/notices',
  '/notifications',
  '/staff',
  '/billing',
  '/support',
  '/settings',
  '/profile',
];

// Normalize a hostname: strip protocol, path, port, a leading `www.`, trailing
// slash and case. So `https://Admin-PGPass.vercel.app/`, `admin-pgpass.vercel.app:443`
// and `admin-pgpass.vercel.app` all compare equal — tolerant of how ADMIN_HOST
// was entered in the dashboard.
function normalizeHost(value: string | null | undefined): string {
  let h = (value || '').trim().toLowerCase();
  h = h.replace(/^https?:\/\//, ''); // strip protocol if the env included it
  h = h.split('/')[0]; // strip any path/trailing slash
  h = h.split(',')[0].trim(); // first of an x-forwarded-host list / ADMIN_HOST entry
  h = h.split(':')[0]; // strip port
  h = h.replace(/^www\./, ''); // treat www. and apex as the same site
  return h;
}

// Which host serves the ADMIN console. Set `ADMIN_HOST` in the admin deployment
// (e.g. `admin-pgpass.vercel.app`, or `admin.yourdomain.com` later). When the
// request's hostname matches, the site root (`/`) maps straight to the admin
// console and the normal app is hidden. When UNSET, admin stays at `/admin` on
// the single host (path-based) — so local dev + a single deploy still work.
const ADMIN_HOST = normalizeHost(process.env.ADMIN_HOST);

// Every hostname that serves the admin console. ADMIN_HOST may list several
// (comma-separated). On a Vercel admin deployment the per-deployment and branch
// URLs (VERCEL_URL / VERCEL_BRANCH_URL — what the Vercel dashboard links to)
// belong to that same deployment, so they open the admin console too; without
// this they showed the landing page and sent /admin to the owner login.
const ADMIN_HOSTS = new Set(
  [
    ...(process.env.ADMIN_HOST || '').split(','),
    ...(ADMIN_HOST ? [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL] : []),
  ]
    .map((h) => normalizeHost(h))
    .filter(Boolean)
);

// Visited-before marker (1 year) — drives "first visit → landing, after → login".
const VISITED_COOKIE = 'pgp_seen';

function hostOf(request: NextRequest): string {
  // Behind a CDN/proxy (Vercel, etc.) the PUBLIC hostname arrives in
  // `x-forwarded-host`; the `host` header can be an internal platform host. Prefer
  // the forwarded host so ADMIN_HOST matching works on the real admin domain.
  return normalizeHost(request.headers.get('x-forwarded-host') || request.headers.get('host'));
}

export function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const requestedSlot =
    parsePanelSlot(request.nextUrl.searchParams.get(PANEL_SLOT_QUERY_PARAM)) ??
    parsePanelSlot(request.headers.get('x-pgpass-slot'));
  const sessionCookie =
    requestedSlot !== null
      ? request.cookies.get(getPanelCookieNames('owner', requestedSlot).session)?.value
      : PANEL_SLOTS.map((slot) => request.cookies.get(getPanelCookieNames('owner', slot).session)?.value).find(
          Boolean
        );
  const host = hostOf(request);
  const isAdminHost = ADMIN_HOSTS.has(host);

  // 0. HOSTNAME ROUTING (separate admin URL).
  if (isAdminHost) {
    // On the admin host, everything funnels to the admin console. The user's URL
    // bar stays on the admin host (rewrite, not redirect) and never shows /admin.
    //
    // CRITICAL: never rewrite framework assets/data (`/_next/*`) or API routes.
    // Rewriting them to `/admin/_next/...` 404s the JS/RSC chunks, so the admin
    // page's client JS never boots and it's stuck on the "Checking admin
    // credentials…" spinner — i.e. the login form never appears. (The matcher
    // already skips `_next/static`, but RSC/data + other `_next/*` requests still
    // reach here and must be passed through untouched.)
    // Segment-exact: '/admins' (the Admins page on this host) must NOT be
    // mistaken for the '/admin' prefix — that left it un-rewritten → 404.
    const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/');
    if (
      !isAdminPath &&
      !pathname.startsWith('/api') &&
      !pathname.startsWith('/_next')
    ) {
      const url = request.nextUrl.clone();
      url.pathname = pathname === '/' ? '/admin' : `/admin${pathname}`;
      // Tag the request so server-rendered pages (the 404 page) know they're on
      // the admin host — the URL there shows `/x`, not `/admin/x`.
      const tagged = new Headers(request.headers);
      tagged.set('x-pgpass-admin-host', '1');
      return withSecurity(request, NextResponse.rewrite(url, { request: { headers: tagged } }));
    }
  } else if (ADMIN_HOST !== '' && (pathname === '/admin' || pathname.startsWith('/admin/'))) {
    // Admin host IS configured but this request is on the MAIN host — the admin
    // console must only be reachable via the admin host. Send them THERE (it
    // used to land on the owner/staff login, which looked like a broken link).
    // Keep the deep link: /admin/pgs/<id>?pgp_u=1 → https://<admin host>/pgs/<id>?pgp_u=1
    const sub = pathname.replace(/^\/admin/, '') || '/';
    return NextResponse.redirect(
      new URL(`${request.nextUrl.protocol}//${ADMIN_HOST}${sub}${request.nextUrl.search}`)
    );
  }

  // 1a. ROOT FLOW: first-ever visit → landing; returning → login (or dashboard if
  // already signed in). Only applies on the main (non-admin) host.
  if (pathname === '/' && !isAdminHost) {
    const seen = request.cookies.get(VISITED_COOKIE)?.value === '1';
    // Explicit "show me the landing" intent (the login page's Back-to-Home link
    // uses /?home) bypasses the returning-visitor redirect — otherwise clicking
    // "Back to Home" just bounced straight back to /login.
    const wantsLanding = request.nextUrl.searchParams.has('home');
    // Already signed in (installed-app launch / returning user) → straight to
    // that panel's home instead of the login form. Presence check only — the
    // destination layouts verify the session server-side (an expired cookie just
    // ends up on login, as before).
    if (!wantsLanding) {
      const hasPanelCookie = (panel: 'owner' | 'resident') =>
        PANEL_SLOTS.some((slot) => !!request.cookies.get(getPanelCookieNames(panel, slot).session)?.value);
      if (hasPanelCookie('owner')) {
        return withSecurity(request, NextResponse.redirect(new URL('/dashboard', request.url)));
      }
      if (hasPanelCookie('resident')) {
        return withSecurity(request, NextResponse.redirect(new URL('/resident/home', request.url)));
      }
    }
    if (seen && !wantsLanding) {
      // Returning visitor → skip the landing page and go to login. The login
      // page forwards an already-authenticated session to the correct dashboard
      // by role (owner/staff → /dashboard, resident → /resident/home), so we
      // don't need to resolve the role here in edge middleware.
      return withSecurity(request, NextResponse.redirect(new URL('/login', request.url)));
    }
    // First visit → show the landing page, and remember they've been here so the
    // next visit skips straight to login/dashboard.
    const res = withSecurity(request, NextResponse.next());
    res.cookies.set(VISITED_COOKIE, '1', {
      maxAge: 60 * 60 * 24 * 365,
      path: '/',
      sameSite: 'lax',
    });
    return res;
    // (withSecurity returns a fresh next() response; setting the cookie on it here
    //  is correct — it's the object actually returned to the browser.)
  }

  // 1. Optimistic session check: redirect to /login if unauthenticated on protected routes
  const isProtected = PROTECTED_PREFIXES.some((prefix) =>
    pathname.startsWith(prefix)
  );

  if (isProtected && !sessionCookie) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('from', pathname);
    return NextResponse.redirect(loginUrl);
  }

  return withSecurity(request, NextResponse.next(), requestedSlot);
}

/**
 * Attach the per-request CSP (nonce) to a response. Applied to every response
 * path above so security headers are never skipped by the routing branches.
 * NOTE: for a plain `next()` we re-create it with the nonce injected into the
 * request headers so RSC can read `x-nonce`; redirects/rewrites just get the
 * response header.
 */
function withSecurity(
  request: NextRequest,
  response: NextResponse,
  requestedSlot?: number | null
): NextResponse {
  const nonce = crypto.randomBytes(16).toString('base64');
  const cspHeader = buildCsp(nonce);

  // Enforce CSP in production; keep Report-Only in dev/staging so new sources
  // can be surfaced via violation reports before they start getting blocked.
  const isStagingOrDev =
    process.env.NODE_ENV !== 'production' ||
    process.env.NEXT_PUBLIC_APP_NAME?.toLowerCase().includes('staging') ||
    process.env.CSP_REPORT_ONLY === 'true';

  const cspHeaderName = isStagingOrDev
    ? 'Content-Security-Policy-Report-Only'
    : 'Content-Security-Policy';

  // Only a pass-through `next()` can carry request-header injection (so RSC reads
  // x-nonce). For redirects/rewrites we just set the response header.
  if (response.headers.get('location') || response.headers.get('x-middleware-rewrite')) {
    response.headers.set(cspHeaderName, cspHeader);
    return response;
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  if (requestedSlot !== null && requestedSlot !== undefined) {
    requestHeaders.set('x-pgpass-slot', String(requestedSlot));
  }
  requestHeaders.set(cspHeaderName, cspHeader);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set(cspHeaderName, cspHeader);
  return res;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, sitemap.xml, robots.txt
     * - public files (svg, png, etc.)
     */
    '/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|offline.html|robots.txt|sitemap.xml|llms.txt|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|webmanifest)$).*)',
  ],
};
