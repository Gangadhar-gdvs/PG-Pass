'use client';

import React, { useCallback, useState } from 'react';
import toast from 'react-hot-toast';
import { CheckCircle2 } from 'lucide-react';
import type { Bed, RentRecord } from '@/types';
import { apiPost } from '@/lib/client/api';
import { emailRentReminder } from '@/lib/client/rentReminders';
import { isOwed, balanceDuePaise } from '@/lib/client/rentStatus';
import { getPhotoViewUrl } from '@/lib/client/uploader';
import { useAsyncData } from '@/hooks/useAsyncData';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage, formatCurrency, getWhatsAppLink, todayIST } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { InfoBanner, KeyValue } from '@/components/ui/dashboard-kit';

export type BedRentEvent = { type: 'paid' | 'reversed' | 'vacated'; bed: Bed };

const receiptNo = (n: number) => `REC-${String(n).padStart(5, '0')}`;

/** A real, persisted bill (not a client-side placeholder). */
const isPersisted = (r: RentRecord | null | undefined): r is RentRecord & { id: string } =>
  !!r?.id && !r.id.startsWith('temp_');

/**
 * Rent + move-out actions for the Rooms & Beds page (bed cards and the bed
 * drawer share them). Every mutation goes through `app/api/**`. Render the
 * returned `dialogs` once, OUTSIDE any drawer (fixed-position dialogs).
 */
export function useBedRentActions({
  pgName,
  isStaff,
  onEvent,
}: {
  pgName: string;
  isStaff: boolean;
  onEvent?: (e: BedRentEvent) => void;
}) {
  const [busy, setBusy] = useState(false); // in-flight guard for paid/approve/vacate/bulk
  const [proof, setProof] = useState<{ bed: Bed; record: RentRecord } | null>(null);
  const [reverseTarget, setReverseTarget] = useState<{ bed: Bed; record: RentRecord } | null>(null);
  const [reverseBusy, setReverseBusy] = useState(false);
  const [vacateBed, setVacateBed] = useState<Bed | null>(null);
  const [emailingRecordId, setEmailingRecordId] = useState<string | null>(null);

  const markPaid = async (bed: Bed, record?: RentRecord | null) => {
    if (busy) return;
    if (!isPersisted(record)) {
      // No bill this month (a guest bed, or rent not generated yet) — say so
      // instead of a false "marked as paid".
      toast.error(`There's no rent bill for bed ${bed.bedLabel} this month, so there's nothing to mark as paid.`);
      return;
    }
    setBusy(true);
    try {
      const data = await apiPost<{ record: { receiptNumber: number } }>(`/api/rent/${record.id}/confirm`, {
        paymentReference: 'Manual confirmation',
      });
      toast.success(`Bed ${bed.bedLabel} marked Paid! Receipt ${receiptNo(data.record.receiptNumber)} issued.`);
      onEvent?.({ type: 'paid', bed });
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not mark this rent as paid'));
    } finally {
      setBusy(false);
    }
  };

  /** Part / advance payment in rupees. Resolves true when recorded. */
  const recordPartial = async (record: RentRecord, rupees: number): Promise<boolean> => {
    if (busy) return false;
    if (!isPersisted(record)) return false;
    if (!Number.isFinite(rupees) || rupees <= 0) {
      toast.error('Enter a valid amount');
      return false;
    }
    setBusy(true);
    try {
      const data = await apiPost<{
        record?: { amountPaidPaise?: number; amountDuePaise?: number; status?: string };
      }>(`/api/rent/${record.id}/partial`, { amountRupees: rupees });
      if (data.record?.status === 'paid') {
        toast.success('Rent fully paid — receipt issued.');
      } else {
        toast.success(
          `Recorded ${formatCurrency(rupees)}. Paid ${formatCurrency((data.record?.amountPaidPaise ?? 0) / 100)} of ${formatCurrency(
            (data.record?.amountDuePaise ?? 0) / 100
          )}.`
        );
      }
      return true;
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not record payment'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const approveProof = async () => {
    if (!proof || busy) return;
    const { bed, record } = proof;
    setBusy(true);
    try {
      const data = await apiPost<{ record: { receiptNumber: number } }>(`/api/rent/${record.id}/confirm`, {
        paymentReference: record.paymentReference,
      });
      toast.success(`Payment approved for ${bed.tenantName || 'the resident'}! Receipt ${receiptNo(data.record.receiptNumber)} issued.`);
      setProof(null);
      onEvent?.({ type: 'paid', bed });
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not approve payment'));
    } finally {
      setBusy(false);
    }
  };

  const doReverse = async (reason: string) => {
    if (!reverseTarget) return;
    const { bed, record } = reverseTarget;
    setReverseBusy(true);
    try {
      await apiPost(`/api/rent/${record.id}/reverse`, { reversalReason: reason });
      toast.success(`Payment reversed. Bed ${bed.bedLabel} is now pending.`);
      setReverseTarget(null);
      onEvent?.({ type: 'reversed', bed });
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not reverse payment'));
    } finally {
      setReverseBusy(false);
    }
  };

  const confirmVacate = async () => {
    if (!vacateBed?.tenantId || busy) return;
    const bed = vacateBed;
    setBusy(true);
    try {
      const res = await apiPost<{ settlement?: { prepaidAfterMoveOut?: { months: string[]; amountPaise: number } } }>(
        `/api/tenants/${bed.tenantId}/moveout`,
        { moveOutDate: todayIST() }
      );
      toast.success(`Bed ${bed.bedLabel} is now vacant`);
      const prepaid = res.settlement?.prepaidAfterMoveOut;
      if (prepaid && prepaid.months.length > 0) {
        toast(
          `${prepaid.months.length} month${prepaid.months.length === 1 ? ' was' : 's were'} paid in advance after the move-out (${formatCurrency(prepaid.amountPaise / 100)}). Refund this to the resident.`,
          { duration: 10_000, icon: '↩️' }
        );
      }
      setVacateBed(null);
      onEvent?.({ type: 'vacated', bed });
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not vacate bed'));
    } finally {
      setBusy(false);
    }
  };

  /** Confirm every still-owed bill in `records` at once (paid/cancelled skipped). */
  const bulkConfirm = async (records: RentRecord[]) => {
    if (busy) return;
    const ids = records.filter((r) => isOwed(r) && isPersisted(r)).map((r) => r.id as string);
    if (ids.length === 0) {
      toast('Nothing pending to confirm');
      return;
    }
    setBusy(true);
    try {
      const data = await apiPost<{ confirmed?: unknown[]; failed?: unknown[] }>('/api/rent/bulk-confirm', {
        recordIds: ids,
      });
      const ok = data.confirmed?.length || 0;
      const failed = data.failed?.length || 0;
      toast.success(`Confirmed ${ok} payment${ok === 1 ? '' : 's'}${failed ? ` · ${failed} skipped` : ''}`);
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not confirm the payments'));
    } finally {
      setBusy(false);
    }
  };

  /** Email ONE resident from the owner's Gmail; falls back to WhatsApp. */
  const emailReminder = async (bed: Bed, record: RentRecord) => {
    if (!record.id || emailingRecordId) return;
    setEmailingRecordId(record.id);
    try {
      await emailRentReminder(record.id, {
        tenantName: bed.tenantName,
        isStaff,
        onWhatsAppFallback: () => {
          if (bed.tenantPhone) {
            const msg = `Namaste ${bed.tenantName || 'Resident'} ji 🙏, a friendly reminder that rent for Bed ${bed.bedLabel} at ${pgName || 'your PG'} is pending.`;
            window.open(getWhatsAppLink(bed.tenantPhone, msg), '_blank');
          }
        },
      });
    } finally {
      setEmailingRecordId(null);
    }
  };

  const openProof = useCallback((bed: Bed, record: RentRecord) => setProof({ bed, record }), []);
  const requestReverse = useCallback((bed: Bed, record: RentRecord) => setReverseTarget({ bed, record }), []);
  const requestVacate = useCallback((bed: Bed) => setVacateBed(bed), []);
  const closeProof = useCallback(() => setProof(null), []);
  const closeVacate = useCallback(() => setVacateBed(null), []);
  const closeReverse = useCallback(() => setReverseTarget(null), []);

  const dialogs = (
    <>
      {/* VERIFY PAYMENT PROOF */}
      {proof && (
        <Drawer
          isOpen
          onClose={closeProof}
          title={`Verify Payment Proof — Bed ${proof.bed.bedLabel}`}
          description={`Resident: ${proof.bed.tenantName || '—'}`}
          width="md"
          footer={
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="outline" className="w-full sm:w-auto" onClick={closeProof}>
                Close
              </Button>
              <Button variant="success" className="w-full sm:w-auto" disabled={busy} onClick={approveProof}>
                <CheckCircle2 className="h-4 w-4" />
                <span>Approve & Issue HRA Receipt</span>
              </Button>
            </div>
          }
        >
          <div className="space-y-4 text-left">
            <div className="well divide-y divide-line px-4">
              {/* The resident's claim carries a UTR + screenshot, not an amount:
                  show what this bill still owes. */}
              <KeyValue
                label="Balance due on this bill"
                value={formatCurrency(balanceDuePaise(proof.record) / 100)}
              />
              {proof.record.paymentReference && (
                <KeyValue
                  label="Claimed UPI UTR"
                  value={<span className="font-mono">{proof.record.paymentReference}</span>}
                />
              )}
            </div>
            {proof.record.proofPhotoId ? (
              <ProofScreenshot photoId={proof.record.proofPhotoId} />
            ) : (
              <div className="well">
                <EmptyState icon3d="doc" title="No screenshot image was attached." />
              </div>
            )}
          </div>
        </Drawer>
      )}

      {/* CONFIRM MOVE-OUT */}
      {vacateBed && (
        <Drawer
          isOpen
          onClose={closeVacate}
          title="Confirm Checkout & Vacate Bed"
          description={`Bed ${vacateBed.bedLabel}${vacateBed.tenantName ? ` (${vacateBed.tenantName})` : ''}`}
          width="sm"
          footer={
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" size="full" onClick={closeVacate}>
                Cancel
              </Button>
              <Button variant="destructive" size="full" disabled={busy} loading={busy} onClick={confirmVacate}>
                Confirm Vacate
              </Button>
            </div>
          }
        >
          <div className="space-y-3 text-left">
            <InfoBanner
              tone="danger"
              icon="alert"
              title={`This will unassign ${vacateBed.tenantName || 'the resident'} from Bed ${vacateBed.bedLabel}`}
              description="Their stay will be archived and their private portal link will stop working."
            />
            <p className="px-1 text-[13px] leading-relaxed text-ink-2">
              Please make sure all dues and the deposit refund are settled before you finish this step.
            </p>
          </div>
        </Drawer>
      )}

      {/* REVERSE A PAYMENT — styled confirm with a required reason */}
      <ConfirmDialog
        open={!!reverseTarget}
        tone="danger"
        title="Reverse this payment?"
        message={
          reverseTarget
            ? `Bed ${reverseTarget.bed.bedLabel} will return to pending. This is recorded in the audit log.`
            : ''
        }
        reasonLabel="Reason for reversal"
        reasonPlaceholder="e.g. Duplicate entry, wrong resident, refund issued"
        confirmLabel="Reverse Payment"
        busy={reverseBusy}
        onConfirm={doReverse}
        onCancel={closeReverse}
      />
    </>
  );

  return {
    busy,
    emailingRecordId,
    markPaid,
    recordPartial,
    openProof,
    requestReverse,
    requestVacate,
    bulkConfirm,
    emailReminder,
    dialogs,
  };
}

export type BedRentActions = ReturnType<typeof useBedRentActions>;

/**
 * The resident's uploaded payment screenshot, via a short-lived presigned URL
 * (the claim stores `proofPhotoId`; there is no stored image URL).
 */
function ProofScreenshot({ photoId }: { photoId: string }) {
  const { data: url, loading, error, reload } = useAsyncData(() => getPhotoViewUrl(photoId), [photoId]);
  if (loading) return <Skeleton className="h-64 w-full rounded-xl" />;
  if (error || !url) {
    return (
      <div className="well space-y-2 p-3 text-center text-[13px] font-medium text-ink-2">
        <p>Couldn’t load the screenshot right now.</p>
        <Button variant="outline" onClick={reload} className="min-h-11">
          Try again
        </Button>
      </div>
    );
  }
  return (
    <div className="well flex items-center justify-center overflow-hidden p-2">
      {/* Short-lived B2 presigned URL of a user upload — next/image can't
          optimise a rotating private URL. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="Payment proof screenshot" className="max-h-96 rounded-xl object-contain" />
    </div>
  );
}
