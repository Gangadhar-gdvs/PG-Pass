import React from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getServerUser } from '@/lib/server/auth/session';
import { ResidentShell } from './ResidentShell';

// Resident-area tab title + NEVER index (private, authenticated data).
export const metadata: Metadata = {
  title: 'My PG',
  robots: { index: false, follow: false },
};

/**
 * Server-gated layout for the resident panel. Verifies the session cookie and
 * that the user is a resident before any HTML ships.
 */
export default async function ResidentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getServerUser('resident');
  if (!user || user.role !== 'resident') {
    redirect('/resident/login');
  }
  return (
    <ResidentShell slot={user.slot} uid={user.uid}>
      {children}
    </ResidentShell>
  );
}
