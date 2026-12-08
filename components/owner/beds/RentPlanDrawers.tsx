'use client';

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { CalendarClock, Wallet } from 'lucide-react';
import type { Tenant } from '@/types';
import { apiPost } from '@/lib/client/api';
import { errorMessage, formatCurrency, getCurrentPeriod } from '@/lib/utils';
import { addMonths, periodLabel, rentForPeriod } from '@/lib/rentPlan';
import { Drawer } from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dropdown } from '@/components/ui/dropdown';

const rupees = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
};

/**
 * Change rent from a chosen month (roadmap, 8 Dec 2026). This month or up to 12
 * months ahead; past and paid bills never change.
 */
export function RentChangeDrawer({ tenant, onClose }: { tenant: Tenant; onClose: () => void }) {
  const [current] = useState(() => getCurrentPeriod());
  const [period, setPeriod] = useState(() => addMonths(getCurrentPeriod(), 1));
  const nowRent = rentForPeriod(tenant, current) ?? 0;
  const [amount, setAmount] = useState(() => String(Math.round(nowRent / 100) || ''));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const paise = rupees(amount);

  const submit = async () => {
    if (!paise || busy) return;
    setBusy(true);
    try {
      const res = await apiPost<{ scheduled: boolean; updatedBills: number; keptBills: number }>(
        `/api/tenants/${tenant.id}/rent-revision`,
        { amountPaise: paise, effectivePeriod: period, ...(reason.trim() ? { reason: reason.trim() } : {}) }
      );
      toast.success(
        `${tenant.name}'s rent is ${formatCurrency(paise / 100)} from ${periodLabel(period)}${
          res.keptBills ? ` · ${res.keptBills} already-paid month${res.keptBills === 1 ? '' : 's'} kept at the old rent` : ''
        }`
      );
      onClose();
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not change the rent'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      isOpen
      onClose={onClose}
      title="Change rent"
      description={`${tenant.name} · now ${formatCurrency(nowRent / 100)}/month`}
      width="md"
      footer={
        <div className="grid w-full grid-cols-2 gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!paise || busy}>
            <CalendarClock className="h-4 w-4" />
            <span>{busy ? 'Saving…' : 'Save new rent'}</span>
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-left">
        <Input
          label="New monthly rent (₹)"
          inputMode="numeric"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ''))}
          error={amount && !paise ? 'Enter a rent above ₹0' : undefined}
        />
        <Dropdown
          label="Starts from"
          value={period}
          onChange={setPeriod}
          options={Array.from({ length: 13 }, (_, i) => {
            const p = addMonths(current, i);
            return { value: p, label: i === 0 ? `${periodLabel(p)} (this month)` : periodLabel(p) };
          })}
          helperText="Unpaid bills from this month on get the new rent. Paid months and earlier bills stay as they are."
        />
        <Input label="Reason (optional)" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Annual revision" />
        {tenant.scheduledRent && tenant.scheduledRent.effectivePeriod > current && (
          <p className="text-[12.5px] font-medium text-muted">
            Already scheduled: {formatCurrency(tenant.scheduledRent.amountPaise / 100)} from {periodLabel(tenant.scheduledRent.effectivePeriod)}. Saving replaces it.
          </p>
        )}
      </div>
    </Drawer>
  );
}

/**
 * Record several months paid at once (roadmap, 8 Dec 2026). Each month gets a
 * paid bill and its own receipt; months already paid are skipped.
 */
export function AdvanceRentDrawer({ tenant, onClose }: { tenant: Tenant; onClose: () => void }) {
  const [current] = useState(() => getCurrentPeriod());
  const [months, setMonths] = useState('3');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  // One key per opened sheet: a retry after a timeout can't record the months twice.
  // (crypto.randomUUID only exists on https / localhost — fall back elsewhere.)
  const [idempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`
  );
  const n = Number(months);
  const rent = rentForPeriod(tenant, current) ?? 0;

  const submit = async () => {
    if (!(n >= 1 && n <= 12) || busy) return;
    setBusy(true);
    try {
      const res = await apiPost<{ periods: string[]; totalPaise: number; firstReceipt: number }>(`/api/tenants/${tenant.id}/advance`, {
        months: n,
        idempotencyKey,
        ...(reference.trim() ? { paymentReference: reference.trim() } : {}),
      });
      toast.success(
        `Recorded ${formatCurrency(res.totalPaise / 100)} for ${periodLabel(res.periods[0])}–${periodLabel(res.periods[res.periods.length - 1])} · receipts REC-${String(
          res.firstReceipt
        ).padStart(5, '0')} onwards`
      );
      onClose();
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not record the advance'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      isOpen
      onClose={onClose}
      title="Advance rent"
      description={`${tenant.name} pays several months at once`}
      width="md"
      footer={
        <div className="grid w-full grid-cols-2 gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="success" onClick={submit} disabled={!(n >= 1 && n <= 12) || busy}>
            <Wallet className="h-4 w-4" />
            <span>{busy ? 'Recording…' : 'Record payment'}</span>
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-left">
        <Dropdown
          label="Months paid"
          value={months}
          onChange={setMonths}
          options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: `${i + 1} month${i ? 's' : ''}` }))}
          helperText={`Starts with the first unpaid month from ${periodLabel(current)}. About ${formatCurrency((rent * (n || 0)) / 100)} at the current rent (a scheduled change is applied).`}
        />
        <Input label="UPI ref / note (optional)" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} placeholder="e.g. UTR 412345678901 or Cash" />
        <p className="text-[12.5px] font-medium text-muted">
          Each month gets its own receipt. If the resident moves out early, the app shows how much to refund.
        </p>
      </div>
    </Drawer>
  );
}
