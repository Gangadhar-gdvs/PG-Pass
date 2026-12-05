'use client';

import React, { useState } from 'react';
import { ArrowRight, CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAsyncData } from '@/hooks/useAsyncData';
import { apiGet, apiPost } from '@/lib/client/api';
import { errorMessage, formatCurrency, formatDateIN } from '@/lib/utils';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';
import type { AdminUpgradeRequest } from '@/lib/server/services/subscriptions.service';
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
    const res = await apiGet<{ requests?: AdminUpgradeRequest[] }>('/api/admin/subscriptions');
    const requests = res.requests || [];
    setNavCount('upgrades', requests.filter((r) => r.status === 'pending').length);
    return requests;
  }, []);

  const [approvingId, setApprovingId] = useState<string | null>(null);
  // Reject: which card has its reason box open, the reason, and an in-flight guard.
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectBusy, setRejectBusy] = useState(false);
  const handleReject = async (requestId: string) => {
    if (rejectBusy) return;
    if (rejectReason.trim().length < 5) {
      toast.error('Tell the owner why in a few words (at least 5 characters).');
      return;
    }
    setRejectBusy(true);
    try {
      await apiPost('/api/admin/subscriptions', { requestId, action: 'reject', reason: rejectReason.trim() });
      toast.success('Request rejected — the owner has been told why');
      setRejectingId(null);
      setRejectReason('');
      reload();
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not reject the request'));
    } finally {
      setRejectBusy(false);
    }
  };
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
                    <span className="text-[15px] font-bold text-ink">{req.ownerName || 'Unknown owner'}</span>
                    {req.pgName && <span className="text-[13px] font-semibold text-ink-2">· {req.pgName}</span>}
                    <Badge variant="brand" className="capitalize">
                      {req.requestedPlan} ({req.billingCycle})
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] font-medium text-muted">
                    <span>
                      Owner ID:{' '}
                      <span className="font-mono text-ink-2" title={req.ownerId}>
                        {req.ownerId ? `${req.ownerId.slice(0, 12)}${req.ownerId.length > 12 ? '…' : ''}` : '—'}
                      </span>
                    </span>
                    {req.ownerId && (
                      <Link
                        href={adminHref(`/pgs/${encodeURIComponent(req.ownerId)}`)}
                        className="inline-flex min-h-8 items-center gap-1 font-bold text-brand-700 underline-offset-2 hover:underline"
                        aria-label={`Open ${req.pgName || req.ownerName || 'this owner'}’s PG`}
                      >
                        Open PG <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    )}
                    {req.createdAt && <span>· Requested {formatDateIN(new Date(req.createdAt))}</span>}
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

              <div className="flex shrink-0 flex-col items-start gap-2 pl-[62px] sm:items-end sm:pl-0">
                {req.status === 'approved' ? (
                  <Badge variant="paid" dot>
                    Approved
                  </Badge>
                ) : req.status === 'rejected' ? (
                  <>
                    <Badge variant="danger" dot>
                      Not approved
                    </Badge>
                    {req.notes && <span className="max-w-[260px] text-xs font-medium text-muted sm:text-right">“{req.notes}”</span>}
                  </>
                ) : rejectingId === req.id ? (
                  <div className="w-full space-y-2 sm:w-[300px]">
                    <label htmlFor={`reject-${req.id}`} className="text-xs font-semibold text-ink-2">
                      Reason (the owner sees this)
                    </label>
                    <textarea
                      id={`reject-${req.id}`}
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      maxLength={300}
                      rows={2}
                      placeholder="e.g. No payment found for this UTR in our account."
                      className="w-full rounded-2xl border border-line bg-white px-3 py-2 text-[13px] text-ink outline-none focus:border-brand"
                    />
                    <div className="flex gap-2">
                      <Button size="md" variant="destructive" loading={rejectBusy} onClick={() => handleReject(req.id)}>
                        Send rejection
                      </Button>
                      <Button size="md" variant="outline" disabled={rejectBusy} onClick={() => setRejectingId(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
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
                    <Button
                      size="md"
                      variant="outline"
                      disabled={!!approvingId}
                      onClick={() => {
                        setRejectingId(req.id);
                        setRejectReason('');
                      }}
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
