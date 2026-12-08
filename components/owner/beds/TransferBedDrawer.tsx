'use client';

import React, { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowRightLeft } from 'lucide-react';
import type { Bed } from '@/types';
import { apiPost } from '@/lib/client/api';
import { errorMessage, formatCurrency } from '@/lib/utils';
import { Drawer } from '@/components/ui/drawer';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dropdown } from '@/components/ui/dropdown';
import { InfoBanner } from '@/components/ui/dashboard-kit';

/**
 * "Move to another bed" (scale audit F1, 8 Dec 2026): shift a resident to a
 * vacant bed in the SAME stay — their app link, pass, deposit and bill history
 * stay. This month's bill is unchanged; next month's bill follows the new rent.
 */
export function TransferBedDrawer({
  bed,
  beds,
  residentName,
  onClose,
  onMoved,
}: {
  /** The resident's current bed (null = closed). */
  bed: Bed | null;
  beds: Bed[];
  residentName: string;
  onClose: () => void;
  onMoved: (to: { roomNumber: string; bedLabel: string }) => void;
}) {
  const vacant = useMemo(
    () =>
      beds
        .filter((b) => b.status === 'vacant' && !b.deletedAt && b.id !== bed?.id)
        .sort((a, b) => `${a.roomNumber}-${a.bedLabel}`.localeCompare(`${b.roomNumber}-${b.bedLabel}`, undefined, { numeric: true })),
    [beds, bed?.id]
  );
  const [targetId, setTargetId] = useState('');
  const [rent, setRent] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const target = vacant.find((b) => b.id === targetId) ?? null;

  const pick = (id: string) => {
    setTargetId(id);
    const b = vacant.find((x) => x.id === id);
    if (b) setRent(String(b.monthlyRent ?? ''));
  };

  const rentRupees = Number(rent);
  const rentValid = Number.isFinite(rentRupees) && rentRupees > 0;

  const submit = async () => {
    if (!bed?.tenantId || !target || !rentValid || busy) return;
    setBusy(true);
    try {
      await apiPost(`/api/tenants/${bed.tenantId}/transfer`, {
        newBedId: target.id,
        rentAmountPaise: Math.round(rentRupees * 100),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      toast.success(`${residentName} moved to Room ${target.roomNumber} · Bed ${target.bedLabel}`);
      onMoved({ roomNumber: target.roomNumber, bedLabel: target.bedLabel });
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not move the resident'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      isOpen={!!bed}
      onClose={onClose}
      title="Move to another bed"
      description={bed ? `${residentName} · now in Room ${bed.roomNumber} · Bed ${bed.bedLabel}` : ''}
      width="md"
      footer={
        <div className="grid w-full grid-cols-2 gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!target || !rentValid || busy}>
            <ArrowRightLeft className="h-4 w-4" />
            <span>{busy ? 'Moving…' : 'Move resident'}</span>
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-left">
        {vacant.length === 0 ? (
          <InfoBanner
            tone="info"
            title="No vacant bed to move to"
            description="Free up a bed, or add rooms, then try again. (Only beds of the PG selected in the switcher are listed.)"
          />
        ) : (
          <>
            <Dropdown
              label="New bed"
              placeholder="Pick a vacant bed"
              value={targetId}
              onChange={pick}
              options={vacant.map((b) => ({
                value: b.id,
                label: `Room ${b.roomNumber} · Bed ${b.bedLabel} — ${formatCurrency(b.monthlyRent)}/mo`,
              }))}
            />
            <Input
              label="Monthly rent from next month (₹)"
              inputMode="numeric"
              value={rent}
              onChange={(e) => setRent(e.target.value.replace(/[^\d]/g, ''))}
              helperText="Filled with the new bed's price — change it if you agreed a different rent. This month's bill stays as it is."
              error={rent && !rentValid ? 'Enter a rent above ₹0' : undefined}
            />
            <Input label="Reason (optional)" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wanted 2-sharing" />
          </>
        )}
      </div>
    </Drawer>
  );
}
