'use client';

import React, { createContext, useContext } from 'react';
import Link from 'next/link';
import type { User } from 'firebase/auth';
import { EmptyState } from '@/components/ui/empty-state';
import { ADMIN_PERMISSION_LABELS, type AdminPermission } from '@/lib/constants/permissions';
import { adminHref } from './adminHref';
import type { AdminMe, AdminSection } from './adminTypes';

/**
 * What every admin page can read from the shared `AdminShell`: the verified
 * admin user, their tier + permissions, and a few shell-level bits (the header
 * search box that filters the PG directory, nav badge counts).
 */
export interface AdminContextValue {
  user: User;
  me: AdminMe;
  isSuper: boolean;
  /** Super admins pass every permission; staff admins only what they were granted. */
  can: (perm: AdminPermission) => boolean;
  roleLabel: string;
  /** Shared PG-directory search (header search pill on desktop + the directory box). */
  search: string;
  setSearch: (value: string) => void;
  /** Badge counts on nav items (e.g. pending upgrades, error logs), set by pages once loaded. */
  navCounts: Partial<Record<AdminSection, number>>;
  setNavCount: (section: AdminSection, count: number | undefined) => void;
}

export const AdminContext = createContext<AdminContextValue | null>(null);

export function useAdmin(): AdminContextValue {
  const value = useContext(AdminContext);
  if (!value) throw new Error('useAdmin() must be used inside <AdminShell>');
  return value;
}

/**
 * Friendly "you can't open this page" state for an admin who lacks the
 * permission (direct URL visit, or the API answered 403). Not an outage, so no
 * Retry — it says who can grant access.
 */
export function AdminNoAccess({
  what,
  permission,
  superOnly = false,
}: {
  what: string;
  permission?: AdminPermission;
  superOnly?: boolean;
}) {
  const description = superOnly
    ? `Only super admins can open ${what}.`
    : `Your admin account can't open ${what} yet. Ask a super admin to give you the "${
        permission ? ADMIN_PERMISSION_LABELS[permission] : 'required'
      }" permission.`;
  return (
    <div className="mx-auto max-w-xl py-6">
      <div className="app-card">
        <EmptyState
          icon3d="alert"
          tint="amber"
          title="No access to this page"
          description={description}
          action={
            <Link href={adminHref('/')} className="btn-soft">
              Back to console
            </Link>
          }
        />
      </div>
    </div>
  );
}

/**
 * Page-level permission gate. Wrap a page's body component so its data hooks
 * never fire (and never 403) for an admin who can't see it.
 */
export function AdminGate({
  permission,
  superOnly = false,
  what,
  children,
}: {
  permission?: AdminPermission;
  superOnly?: boolean;
  what: string;
  children: React.ReactNode;
}) {
  const { can, isSuper } = useAdmin();
  const allowed = superOnly ? isSuper : permission ? can(permission) : true;
  if (!allowed) return <AdminNoAccess what={what} permission={permission} superOnly={superOnly} />;
  return <>{children}</>;
}
