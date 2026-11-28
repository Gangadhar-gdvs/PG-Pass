import type { MetadataRoute } from 'next';

/**
 * Dynamic web app manifest. The ADMIN deployment (ADMIN_HOST is set) installs as
 * "PG-Pass Admin" so it's clearly distinct from the owner/resident app on the
 * home screen; every other deployment installs as "PGPass".
 *
 * Served at /manifest.webmanifest and referenced automatically by Next from the
 * root metadata (which points at /manifest.json → Next maps the file-convention
 * route). We also keep `manifest: '/manifest.webmanifest'` explicit in layout.
 */
const IS_ADMIN = !!process.env.ADMIN_HOST?.trim();

export default function manifest(): MetadataRoute.Manifest {
  const name = IS_ADMIN ? 'PG-Pass Admin' : 'PGPass — Smart PG Management, Made Easy';
  const shortName = IS_ADMIN ? 'PG-Pass Admin' : 'PGPass';
  const description = IS_ADMIN
    ? 'Admin console for the PGPass platform.'
    : 'Manage rooms, beds, residents, rent, maintenance and notices — all in one place.';

  return {
    name,
    short_name: shortName,
    description,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#EEE8FE',
    theme_color: '#7B3FF2',
    orientation: 'portrait',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
  };
}
