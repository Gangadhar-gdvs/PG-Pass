import type { MetadataRoute } from 'next';

/**
 * robots.txt — only the PUBLIC marketing pages are crawlable. Everything behind
 * auth or carrying tenant data is disallowed.
 *
 * IMPORTANT: robots.txt is defense-in-depth ONLY — compliant crawlers honour it,
 * but it is NOT a security boundary (a crawler can ignore it). The real
 * protection is that every private route is SERVER-GATED (the owner/resident
 * layouts redirect unauthenticated visitors to login before any HTML ships) and
 * is client-rendered (no tenant data is embedded in the initial HTML). The
 * token pass pages (/portal, /t) also send `X-Robots-Tag: noindex` headers.
 */
const SITE = process.env.NEXT_PUBLIC_APP_URL || 'https://pgpass.in';

// Staging/preview/dev must not be crawled at all (duplicate content + it exposes
// a non-prod environment). Only production serves a permissive robots.txt.
const IS_PRODUCTION =
  process.env.NODE_ENV === 'production' &&
  !(process.env.NEXT_PUBLIC_APP_NAME || '').toLowerCase().includes('staging');

export default function robots(): MetadataRoute.Robots {
  if (!IS_PRODUCTION) {
    // Block everything on non-production hosts.
    return { rules: [{ userAgent: '*', disallow: '/' }] };
  }
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/privacy', '/terms'],
        disallow: [
          '/api/',
          '/admin',
          '/dashboard',
          '/beds',
          '/requests',
          '/tenants',
          '/guests',
          '/analytics',
          '/maintenance',
          '/expenses',
          '/deposits',
          '/rent',
          '/staff',
          '/billing',
          '/profile',
          '/utilities',
          '/inventory',
          '/notices',
          '/reports',
          '/settings',
          '/support',
          '/tasks',
          '/visitors',
          '/resident/', // resident app area + resident/login
          '/portal/', // tokenised resident rent pass
          '/t/', // short tokenised resident pass
          '/login',
        ],
      },
    ],
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}
