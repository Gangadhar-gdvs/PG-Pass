'use client';

import React from 'react';
import { PageHeader } from '@/components/ui/dashboard-kit';
import { AdminUsersPanel } from '@/components/admin/AdminUsersPanel';
import { AdminGate } from '@/components/admin/AdminContext';

/** `/admin/admins` — super-only: add staff admins and control what each can access. */
export default function AdminAdminsPage() {
  return (
    <AdminGate superOnly what="admin management">
      <PageHeader
        icon="staff"
        tint="indigo"
        title="Admins"
        subtitle="Add staff admins and control exactly what each one can access."
      />
      <AdminUsersPanel />
    </AdminGate>
  );
}
