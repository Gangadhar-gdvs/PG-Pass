'use client';

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { CircleCheck, Pencil, Trash2, Wrench } from 'lucide-react';
import type { Bed, BedStatus } from '@/types';
import { apiDelete, apiPatch } from '@/lib/client/api';
import { errorMessage, formatCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { KeyValue } from '@/components/ui/dashboard-kit';
import { Icon3D } from '@/components/brand/Icon3D';
import type { ConfirmOptions } from '@/components/ui/confirm-dialog';
import {
  MAX_BED_LABEL_LENGTH,
  bedHasOccupant,
  bedLabelTaken,
  normalizeBedLabel,
  rentInputToPaise,
} from './bedStatus';

/**
 * Inventory edits for one bed, inside the bed drawer:
 *  - rent + bed name (PATCH /api/beds/[id]) — the name only while nobody is in
 *    the bed, so resident records and bills never disagree with it;
 *  - under maintenance ⇄ available (beds with no resident or guest only — the
 *    API refuses status changes on occupied beds);
 *  - remove (soft delete, owners only) after a confirm.
 */
export function BedSettings({
  bed,
  beds,
  canEdit,
  canDelete,
  askConfirm,
  onStatusChanged,
  onDeleted,
}: {
  bed: Bed;
  /** Live beds — to catch a duplicate name in the same room. */
  beds: Bed[];
  /** Owner, or staff with Manage beds. */
  canEdit: boolean;
  /** Owners only (the API refuses staff). */
  canDelete: boolean;
  askConfirm: (opts: ConfirmOptions) => Promise<boolean>;
  onStatusChanged: (bed: Bed, status: BedStatus) => void;
  onDeleted: (bed: Bed) => void;
}) {
  const occupied = bedHasOccupant(bed);
  const [editing, setEditing] = useState(false);
  const [rentInput, setRentInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [errors, setErrors] = useState<{ rent?: string; label?: string }>({});
  const [busy, setBusy] = useState<'save' | 'status' | 'delete' | null>(null);

  if (!canEdit && !canDelete) return null;

  const startEdit = () => {
    setRentInput(bed.monthlyRent ? String(bed.monthlyRent) : '');
    setLabelInput(bed.bedLabel);
    setErrors({});
    setEditing(true);
  };

  const save = async () => {
    if (busy) return;
    const nextErrors: { rent?: string; label?: string } = {};
    const rentPaise = rentInputToPaise(rentInput);
    if (rentPaise === null) nextErrors.rent = 'Enter the monthly rent in rupees, e.g. 8000.';
    const label = occupied ? bed.bedLabel : normalizeBedLabel(labelInput);
    if (!label) nextErrors.label = `Give the bed a name of up to ${MAX_BED_LABEL_LENGTH} characters.`;
    else if (label !== bed.bedLabel && bedLabelTaken(beds, bed, label)) {
      nextErrors.label = `Room ${bed.roomNumber} already has a bed called ${label}.`;
    }
    setErrors(nextErrors);
    if (nextErrors.rent || nextErrors.label || rentPaise === null || !label) return;

    const currentPaise = bed.rentAmountPaise ?? Math.round((bed.monthlyRent || 0) * 100);
    const patch: { rentAmountPaise?: number; bedLabel?: string } = {};
    if (rentPaise !== currentPaise) patch.rentAmountPaise = rentPaise;
    if (label !== bed.bedLabel) patch.bedLabel = label;
    if (!patch.rentAmountPaise && !patch.bedLabel) {
      setEditing(false);
      return;
    }

    setBusy('save');
    try {
      await apiPatch(`/api/beds/${encodeURIComponent(bed.id)}`, patch);
      toast.success(`Bed ${label} updated`);
      setEditing(false);
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not save the bed. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const setStatus = async (status: 'maintenance' | 'vacant') => {
    if (busy) return;
    setBusy('status');
    try {
      await apiPatch(`/api/beds/${encodeURIComponent(bed.id)}`, { status });
      toast.success(
        status === 'maintenance'
          ? `Bed ${bed.bedLabel} is under maintenance`
          : `Bed ${bed.bedLabel} is available again`
      );
      onStatusChanged(bed, status);
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not change the bed status. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (busy) return;
    const ok = await askConfirm({
      title: `Remove bed ${bed.bedLabel}?`,
      message:
        'It disappears from Rooms & Beds and can’t be assigned. Past stays and bills that mention it are kept. You can add it back later with “Add room / beds”.',
      confirmLabel: 'Remove bed',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy('delete');
    try {
      await apiDelete(`/api/beds/${encodeURIComponent(bed.id)}`);
      toast.success(`Bed ${bed.bedLabel} removed`);
      onDeleted(bed);
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not remove the bed. Please try again.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="well space-y-3 p-4" aria-label="Bed settings">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-[13px] font-bold text-ink-2">
          <Icon3D name="tools" size={22} />
          Bed settings
        </h4>
        {canEdit && !editing && (
          <Button variant="soft" size="sm" onClick={startEdit}>
            <Pencil className="h-4 w-4" />
            <span>Edit</span>
          </Button>
        )}
      </div>

      {editing ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Input
            label="Bed name"
            value={occupied ? bed.bedLabel : labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            maxLength={MAX_BED_LABEL_LENGTH}
            disabled={occupied}
            error={errors.label}
            helperText={occupied ? 'You can rename this bed once it’s empty.' : undefined}
          />
          <Input
            label="Monthly rent (₹)"
            type="number"
            inputMode="numeric"
            min={1}
            value={rentInput}
            onChange={(e) => setRentInput(e.target.value)}
            error={errors.rent}
            helperText={
              occupied ? 'Applies from the next monthly bill. This month’s bill stays as it is.' : undefined
            }
          />
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={busy === 'save'}>
              Cancel
            </Button>
            <Button type="submit" loading={busy === 'save'}>
              Save changes
            </Button>
          </div>
        </form>
      ) : (
        <div className="divide-y divide-line">
          <KeyValue label="Bed name" value={bed.bedLabel} />
          <KeyValue label="Monthly rent" value={<span className="font-mono-numbers">{formatCurrency(bed.monthlyRent)}</span>} />
        </div>
      )}

      {!editing && canEdit && !occupied && (
        <div className="space-y-1.5 border-t border-line pt-3">
          {bed.status === 'maintenance' ? (
            <Button variant="success" size="full" loading={busy === 'status'} onClick={() => setStatus('vacant')}>
              <CircleCheck className="h-4 w-4" />
              <span>Mark available again</span>
            </Button>
          ) : (
            <Button variant="outline" size="full" loading={busy === 'status'} onClick={() => setStatus('maintenance')}>
              <Wrench className="h-4 w-4" />
              <span>Mark under maintenance</span>
            </Button>
          )}
          <p className="px-1 text-xs font-medium text-muted">
            {bed.status === 'maintenance'
              ? 'Residents and guests can be added once it’s available.'
              : 'A bed under maintenance can’t be assigned until you mark it available.'}
          </p>
        </div>
      )}

      {!editing && occupied && canEdit && (
        <p className="border-t border-line pt-3 text-xs font-medium text-muted">
          To put this bed under maintenance or remove it, move the {bed.status === 'guest' ? 'guest' : 'resident'} out first.
        </p>
      )}

      {!editing && canDelete && !occupied && (
        <Button variant="destructive" size="full" loading={busy === 'delete'} onClick={remove}>
          <Trash2 className="h-4 w-4" />
          <span>Remove bed</span>
        </Button>
      )}
    </section>
  );
}
