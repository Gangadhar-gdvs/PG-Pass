import type { MetadataRoute } from 'next';

/**
 * Sitemap — PUBLIC marketing pages ONLY. We deliberately never list any
 * authenticated, data-bearing, or tokenised route here (no dashboard, no
 * resident area, no /portal or /t token pages) so they're never surfaced to
 * search engines.
 */
const SITE = process.env.NEXT_PUBLIC_APP_URL || 'https://pgpass.in';

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    { url: `${SITE}/`, lastModified: now, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE}/privacy`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE}/terms`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
  ];
}
