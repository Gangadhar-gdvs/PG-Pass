'use client';

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { BedDouble } from 'lucide-react';
import { apiPost } from '@/lib/client/api';
import { useAsyncData } from '@/hooks/useAsyncData';
import { apiGet } from '@/lib/client/api';
import { useOwnerSession } from '@/hooks/useOwner';
import { errorMessage, formatCurrency } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { Button } from '@/components/ui/button';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';
import type { Bed, Tenant } from '@/types';

export interface ConfirmedStay {
  tenant: Tenant;
  portalUrl: string;
}

const rupeesToPaise = (v: string) => Math.round((Number(v) || 0) * 100);

/** Every active bed (the list API pages at 100) — vacant ones may sit past page 1. */
async function loadAllBeds(): Promise<Bed[]> {
  const all: Bed[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const qs = new URLSearchParams({ limit: '100', ...(cursor ? { startAfter: cursor } : {}) });
    const { beds = [] } = await apiGet<{ beds?: Bed[] }>(`/api/beds?${qs.toString()}`);
    all.push(...beds);
    if (beds.length < 100) break;
    cursor = beds[beds.length - 1].id;
  }
  return all;
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Owner confirms the room agreed with the resident → creates the stay (same
 * server validation as "Add resident") and completes the join request in one
 * step. Only VACANT beds are offered; the server re-checks inside a transaction.
 */
export function ConfirmRoomForm({
  requestId,
  residentName,
  residentPhone,
  preferredMoveIn,
  onDone,
  onCancel,
}: {
  requestId: string;
  residentName: string;
  residentPhone: string;
  preferredMoveIn?: string | null;
  onDone: (stay: ConfirmedStay) => void;
  onCancel: () => void;
}) {
  const { properties } = useOwnerSession();
  const multiProperty = properties.length > 1;
  const propertyName = (id?: string) => properties.find((p) => p.id === id)?.pgName || '';
  const { data, loading, error, reload } = useAsyncData(() => loadAllBeds(), []);
  const vacant = (data ?? [])
    .filter((b) => b.status === 'vacant' && !b.deletedAt)
    .sort((a, b) => `${a.roomNumber}${a.bedLabel}`.localeCompare(`${b.roomNumber}${b.bedLabel}`, 'en', { numeric: true }));

  const [bedId, setBedId] = useState('');
  const [name, setName] = useState(residentName);
  const [phone, setPhone] = useState(residentPhone.replace(/\D/g, '').slice(-10));
  const [email, setEmail] = useState('');
  const [moveInDate, setMoveInDate] = useState(() => preferredMoveIn || localToday());
  const [rent, setRent] = useState('');
  const [deposit, setDeposit] = useState('');
  const [depositPaid, setDepositPaid] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  const bed = vacant.find((b) => b.id === bedId);
  const bedRentRupees = bed ? Math.round((bed.rentAmountPaise ?? (bed.monthlyRent || 0) * 100) / 100) : 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!bedId) return setFormError('Choose the bed you agreed on.');
    if (name.trim().length < 2) return setFormError('Enter the resident’s name.');
    if (!/^[6-9]\d{9}$/.test(phone)) return setFormError('Enter a valid 10-digit mobile number.');
    const depositPaise = rupeesToPaise(deposit);
    const paidPaise = rupeesToPaise(depositPaid);
    if (paidPaise > depositPaise) return setFormError('Deposit paid can’t be more than the deposit.');
    setFormError('');
    setBusy(true);
    try {
      const stay = await apiPost<ConfirmedStay>(
        `/api/owners/join-requests/${encodeURIComponent(requestId)}/confirm`,
        {
          bedId,
          name: name.trim(),
          phone,
          email: email.trim() || undefined,
          idProofType: 'aadhaar',
          moveInDate,
          securityDepositPaise: depositPaise,
          depositPaidPaise: paidPaise,
          // Empty or 0 → use the bed's own rate (the server needs a positive amount).
          ...(rupeesToPaise(rent) > 0 ? { initialRentAmountPaise: rupeesToPaise(rent) } : {}),
        }
      );
      toast.success(`Room confirmed for ${stay.tenant.name}`);
      onDone(stay);
    } catch (err: unknown) {
      setFormError(errorMessage(err, 'Couldn’t confirm the room. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (error) return <LoadError message={error} onRetry={reload} title="Couldn’t load your beds" />;
  if (loading) return <Skeleton className="h-40 w-full rounded-2xl" />;

  if (vacant.length === 0) {
    return (
      <div className="rounded-2xl bg-warning-bg/60 p-4 text-[13.5px] font-semibold text-ink-2">
        No vacant bed right now. Free up or add a bed in <strong>Rooms &amp; Beds</strong>, then confirm the room here.
        <div className="mt-3">
          <Button variant="outline" onClick={onCancel}>
            Back to chat
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Confirm room">
      <div>
        <label htmlFor="confirm-bed" className="mb-1.5 block text-[13px] font-semibold text-ink-2">
          Bed agreed with the resident
        </label>
        <div className="relative">
          <BedDouble className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-brand" />
          <select
            id="confirm-bed"
            value={bedId}
            onChange={(e) => setBedId(e.target.value)}
            className="h-12 w-full appearance-none rounded-2xl border border-line bg-white pl-9 pr-3 text-[14px] font-semibold text-ink outline-none focus:border-brand-300 focus:ring-2 focus:ring-brand-100"
          >
            <option value="">Select a vacant bed…</option>
            {vacant.map((b) => (
              <option key={b.id} value={b.id}>
                {`${multiProperty ? `${propertyName(b.propertyId) || 'PG'} — ` : ''}Room ${b.roomNumber} · Bed ${b.bedLabel}${b.sharingType ? ` · ${b.sharingType}-sharing` : ''} · ${formatCurrency(
                  (b.rentAmountPaise ?? (b.monthlyRent || 0) * 100) / 100
                )}/mo`}
              </option>
            ))}
          </select>
        </div>
      </div>

      <Input label="Resident name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      <PhoneInput label="Mobile number (as agreed)" value={phone} onChange={setPhone} />
      <Input
        label="Email (optional — for receipts)"
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        autoComplete="off"
      />
      <Input label="Move-in date" type="date" value={moveInDate} onChange={(e) => setMoveInDate(e.target.value)} />
      <Input
        label={`Monthly rent (₹)${bed ? ` — bed rate ₹${bedRentRupees}` : ''}`}
        inputMode="numeric"
        placeholder={bed ? String(bedRentRupees) : 'Choose a bed first'}
        value={rent}
        onChange={(e) => setRent(e.target.value.replace(/[^\d]/g, ''))}
        helperText="Leave empty to use the bed’s rate."
      />
      <div className="grid grid-cols-2 gap-3">
        <Input
          label="Security deposit (₹)"
          inputMode="numeric"
          value={deposit}
          onChange={(e) => setDeposit(e.target.value.replace(/[^\d]/g, ''))}
        />
        <Input
          label="Deposit paid now (₹)"
          inputMode="numeric"
          value={depositPaid}
          onChange={(e) => setDepositPaid(e.target.value.replace(/[^\d]/g, ''))}
        />
      </div>

      {formError && (
        <p role="alert" className="rounded-xl bg-danger-bg px-3 py-2 text-[13px] font-semibold text-danger-ink">
          {formError}
        </p>
      )}

      <div className="flex gap-2 pt-1">
        <Button type="button" variant="outline" onClick={onCancel} className="flex-1">
          Back
        </Button>
        <Button type="submit" variant="solid" loading={busy} className="flex-1">
          Confirm room
        </Button>
      </div>
    </form>
  );
}
