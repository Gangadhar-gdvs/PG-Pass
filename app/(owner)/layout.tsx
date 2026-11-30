import React from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getServerUser } from '@/lib/server/auth/session';
import { getStaffPermissions } from '@/lib/server/auth/entitlements';
import { OwnerShell } from './OwnerShell';

// Owner-area tab title + NEVER index (private, authenticated data). This is
// defence-in-depth on top of the server-gated redirect below and client-only
// data loading.
export const metadata: Metadata = {
  title: 'PG Console',
  robots: { index: false, follow: false },
};

/**
 * Server Component auth gate for the whole owner area.
 *
 * The `__session` cookie is verified on the server before any HTML is sent, so
 * an unauthenticated visitor is redirected to /login with zero client JS, and
 * an authenticated owner gets the shell + `uid`/`ownerId` immediately — no more
 * full-screen "Loading Dashboard…" spinner while the client waits on
 * `onAuthStateChanged`, which was the dominant first-paint delay on mobile.
 */
export default async function OwnerLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getServerUser('owner');

  // Owners and staff operate the owner console; admins have their own /admin.
  if (!user || (user.role !== 'owner' && user.role !== 'staff')) {
    redirect('/login');
  }

  const session = {
    uid: user.uid,
    slot: user.slot,
    role: user.role,
    ownerId: user.ownerId || user.uid,
    email: user.email,
    phoneNumber: user.phoneNumber,
    // Staff permissions drive which menu items are shown (server-enforced
    // anyway); resolved here so menus render correctly on first paint.
    permissions: user.role === 'staff' ? await getStaffPermissions(user.uid) : undefined,
  };

  return <OwnerShell session={session}>{children}</OwnerShell>;
}
