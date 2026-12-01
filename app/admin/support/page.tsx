'use client';

import React from 'react';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';
import { PageHeader } from '@/components/ui/dashboard-kit';
import { AdminSupportPanel } from '@/components/support/AdminSupportPanel';
import { AdminGate } from '@/components/admin/AdminContext';

/** `/admin/support` — live owner support conversations (one thread per owner). */
export default function AdminSupportPage() {
  return (
    <AdminGate permission={ADMIN_PERMISSIONS.SUPPORT_MANAGE} what="owner support">
      <PageHeader
        icon="bell-purple"
        tint="violet"
        title="Owner"
        highlight="Support"
        subtitle="Live conversations with PG owners — one thread per owner."
      />
      <AdminSupportPanel />
    </AdminGate>
  );
}
