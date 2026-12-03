'use client';

import React, { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAsyncData } from '@/hooks/useAsyncData';
import { apiGet, apiPost } from '@/lib/client/api';
import { errorMessage, formatCurrency } from '@/lib/utils';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';
import type { SubscriptionRequest } from '@/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ListSkeleton } from '@/components/ui/skeletons';
import { LoadError } from '@/components/ui/load-error';
import { PageHeader } from '@/components/ui/dashboard-kit';
import { IconBubble } from '@/components/brand/Icon3D';
import { useAdmin, AdminGate, AdminNoAccess } from '@/components/admin/AdminContext';
import { adminHref } from '@/components/admin/adminHref';
import Link from 'next/link';

/** `/admin/upgrades` — pending SaaS plan upgrades (direct UPI UTR settlements). */
export default function AdminUpgradesPage() {
  return (
    <AdminGate permission={ADMIN_PERMISSIONS.SUBSCRIPTIONS_MANAGE} what="upgrade requests">
      <UpgradeRequests />
    </AdminGate>
  );
}

function UpgradeRequests() {
  const { setNavCount } = useAdmin();
  const { data, loading, error, denied, reload } = useAsyncData(async () => {
    const res = await apiGet<{ requests?: SubscriptionRequest[] }>('/api/admin/subscriptions');
    const requests = res.requests || [];
    setNavCount('upgrades', requests.filter((r) => r.status !== 'approved').length);
    return requests;
  }, []);

  const [approvingId, setApprovingId] = useState<string | null>(null);
  const handleApproveUpgrade = async (requestId: string) => {
    if (approvingId) return; // no double-approve on a double tap
    setApprovingId(requestId);
    try {
      await apiPost('/api/admin/subscriptions', { requestId, action: 'approve' });
      toast.success('Subscription plan upgraded successfully');
      reload();
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not approve upgrade'));
    } finally {
      setApprovingId(null);
    }
  };

  if (denied) return <AdminNoAccess what="upgrade requests" permission={ADMIN_PERMISSIONS.SUBSCRIPTIONS_MANAGE} />;
  const upgradeRequests = data || [];

  return (
    <>
      <PageHeader
        icon="rupee"
        tint="mint"
        title="Pending SaaS"
        highlight="Upgrades"
        subtitle="Verify direct UPI UTR settlements and activate owner Growth / Pro quotas."
        actions={
          <Button size="md" variant="outline" onClick={reload} loading={loading}>
            Refresh
          </Button>
        }
      />

      {loading && upgradeRequests.length === 0 ? (
        <ListSkeleton rows={3} />
      ) : error && !data ? (
        <LoadError title="Couldn't load upgrade requests" message={error} onRetry={reload} />
      ) : upgradeRequests.length === 0 ? (
        <div className="app-card">
          <EmptyState icon3d="check" title="No pending upgrade requests" description="All accounts are on authorized tiers." />
        </div>
      ) : (
        <div className="space-y-3 stagger">
          {upgradeRequests.map((req) => (
            <div key={req.id} className="app-card flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
              <div className="flex min-w-0 flex-1 items-start gap-3.5">
                <IconBubble icon="rupee-badge" tint="mint" size={40} />
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-bold text-ink">
                      Owner ID:{' '}
                      {req.ownerId ? (
                        <Link
                          href={adminHref(`/pgs/${encodeURIComponent(req.ownerId)}`)}
                          className="font-mono text-[13px] font-bold text-brand-700 underline-offset-2 hover:underline"
                        >
                          {req.ownerId.slice(0, 8)}… open PG
                        </Link>
                      ) : (
                        <span className="font-mono text-[13px]">—</span>
                      )}
                    </span>
                    <Badge variant="brand" className="capitalize">
                      {req.requestedPlan} ({req.billingCycle})
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-lg font-extrabold leading-none text-success-ink font-mono-numbers">
                      {formatCurrency((req.amountPaise || 0) / 100)}
                    </span>
                    <span className="text-[13px] font-medium text-muted">
                      Submitted UTR: <strong className="font-mono font-bold text-ink">{req.utrReference}</strong>
                    </span>
                  </div>
                </div>
              </div>

              <div className="shrink-0 pl-[62px] sm:pl-0">
                {req.status === 'approved' ? (
                  <Badge variant="paid" dot>
                    Approved
                  </Badge>
                ) : (
                  <Button
                    size="md"
                    variant="success"
                    loading={approvingId === req.id}
                    disabled={!!approvingId}
                    onClick={() => handleApproveUpgrade(req.id)}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Approve & Activate Quotas
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
