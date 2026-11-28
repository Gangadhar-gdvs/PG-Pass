'use client';

import React, { useState } from 'react';
import { Hash, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/input';
import { Dropdown } from '@/components/ui/dropdown';
import { Drawer } from '@/components/ui/drawer';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ActivityRow, FilterChips, SectionCard, InfoBanner } from '@/components/ui/dashboard-kit';
import { type Icon3DName, type Tint } from '@/components/brand/Icon3D';
import { errorMessage, formatDateIN } from '@/lib/utils';
import { apiPost, apiPatch, apiDelete } from '@/lib/client/api';
import { ASSET_CATEGORY_LABELS, ASSET_CONDITION_LABELS, MAX_ASSET_QUANTITY, warrantyStatus } from '@/lib/assets';
import type { Asset, AssetCategory, AssetCondition, AssetHistoryEntry, AssetLocation } from '@/types';
import toast from 'react-hot-toast';

const CATEGORY_OPTIONS = (Object.keys(ASSET_CATEGORY_LABELS) as AssetCategory[]).map((c) => ({
  value: c,
  label: ASSET_CATEGORY_LABELS[c],
}));
const CONDITIONS = Object.keys(ASSET_CONDITION_LABELS) as AssetCondition[];

function historyText(h: AssetHistoryEntry): { title: string; icon: Icon3DName; tint: Tint } {
  switch (h.action) {
    case 'created': {
      const bad = h.toCondition === 'damaged' || h.toCondition === 'missing';
      return {
        title: `Added · qty ${h.toQuantity ?? '—'}${h.toCondition ? ` · ${ASSET_CONDITION_LABELS[h.toCondition]}` : ''}`,
        icon: bad ? 'alert' : 'check',
        tint: bad ? 'peach' : 'mint',
      };
    }
    case 'condition':
      return {
        title: `${h.fromCondition ? ASSET_CONDITION_LABELS[h.fromCondition] : '—'} → ${h.toCondition ? ASSET_CONDITION_LABELS[h.toCondition] : '—'}`,
        icon: h.toCondition === 'damaged' || h.toCondition === 'missing' ? 'alert' : 'check',
        tint: h.toCondition === 'damaged' || h.toCondition === 'missing' ? 'peach' : 'mint',
      };
    case 'quantity':
      return { title: `Quantity ${h.fromQuantity} → ${h.toQuantity}`, icon: 'grid', tint: 'indigo' };
    case 'deleted':
      return { title: 'Removed from inventory', icon: 'alert', tint: 'rose' };
    default:
      return { title: `Edited ${(h.fields || []).join(', ')}`, icon: 'doc', tint: 'sky' };
  }
}

/* ---------------- Add / edit sheet ---------------- */

export function AssetDrawer({
  asset,
  rooms,
  propertyId,
  defaultRoom,
  todayIso,
  onClose,
  onSaved,
  onDeleted,
}: {
  asset: Asset | null; // null = create
  rooms: string[];
  propertyId?: string;
  defaultRoom?: string;
  todayIso: string;
  onClose: () => void;
  onSaved: (asset: Asset) => void;
  onDeleted: (id: string) => void;
}) {
  const editing = asset !== null;
  const [location, setLocation] = useState<AssetLocation>(asset?.location || (rooms.length > 0 ? 'room' : 'common'));
  const [roomNumber, setRoomNumber] = useState(asset?.roomNumber || defaultRoom || rooms[0] || '');
  const [name, setName] = useState(asset?.name || '');
  const [category, setCategory] = useState<AssetCategory>(asset?.category || 'furniture');
  const [quantity, setQuantity] = useState(String(asset?.quantity ?? 1));
  const [condition, setCondition] = useState<AssetCondition>(asset?.condition || 'good');
  const [purchaseDate, setPurchaseDate] = useState(asset?.purchaseDate || '');
  const [warrantyUntil, setWarrantyUntil] = useState(asset?.warrantyUntil || '');
  const [notes, setNotes] = useState(asset?.notes || '');
  const [changeNote, setChangeNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const qty = Number(quantity);
  const qtyError =
    !/^\d+$/.test(quantity.trim()) || qty > MAX_ASSET_QUANTITY || qty < (editing ? 0 : 1)
      ? `Enter a whole number from ${editing ? 0 : 1} to ${MAX_ASSET_QUANTITY}`
      : undefined;
  const nameError = name.trim().length > 0 && name.trim().length < 2 ? 'Name must be at least 2 characters' : undefined;
  const warrantyError =
    purchaseDate && warrantyUntil && warrantyUntil < purchaseDate ? 'Warranty cannot end before the purchase date' : undefined;
  const canSave =
    !saving && name.trim().length >= 2 && !qtyError && !warrantyError && (location === 'common' || !!roomNumber);

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const payload = editing
        ? {
            name: name.trim(),
            category,
            quantity: qty,
            condition,
            purchaseDate: purchaseDate || null,
            warrantyUntil: warrantyUntil || null,
            notes: notes.trim() || null,
            note: changeNote.trim() || undefined,
          }
        : {
            propertyId,
            location,
            roomNumber: location === 'room' ? roomNumber : undefined,
            name: name.trim(),
            category,
            quantity: qty,
            condition,
            purchaseDate: purchaseDate || null,
            warrantyUntil: warrantyUntil || null,
            notes: notes.trim() || undefined,
          };
      const data = editing
        ? await apiPatch<{ asset: Asset }>(`/api/assets/${asset.id}`, payload)
        : await apiPost<{ asset: Asset }>('/api/assets', payload);
      toast.success(editing ? 'Item updated' : 'Item added');
      onSaved(data.asset);
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not save the item'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!asset) return;
    setSaving(true);
    try {
      await apiDelete(`/api/assets/${asset.id}`);
      toast.success('Item removed');
      onDeleted(asset.id);
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not remove the item'));
    } finally {
      setSaving(false);
      setConfirmDelete(false);
    }
  };

  const ws = warrantyStatus(warrantyUntil || null, todayIso);

  return (
    <>
      <Drawer
        isOpen
        onClose={onClose}
        title={editing ? asset.name : 'Add inventory item'}
        description={
          editing
            ? asset.location === 'room'
              ? `Room ${asset.roomNumber} · ${ASSET_CATEGORY_LABELS[asset.category]}`
              : `Common area · ${ASSET_CATEGORY_LABELS[asset.category]}`
            : 'Track what is in each room so damage and missing items have a trail'
        }
        width="md"
        footer={
          <div className="grid grid-cols-2 gap-2.5 sm:flex sm:justify-end">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" variant="solid" onClick={save} loading={saving} disabled={!canSave}>
              {editing ? 'Save changes' : 'Add item'}
            </Button>
          </div>
        }
      >
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="app-card space-y-4 p-4 sm:p-5">
            {!editing && (
              <>
                <div className="space-y-1.5">
                  <span className="text-[13px] font-semibold text-ink-2">Where is it?</span>
                  <FilterChips<AssetLocation>
                    options={[
                      { value: 'room', label: 'In a room' },
                      { value: 'common', label: 'Common area' },
                    ]}
                    value={location}
                    onChange={setLocation}
                  />
                </div>
                {location === 'room' &&
                  (rooms.length > 0 ? (
                    <Dropdown
                      label="Room"
                      value={roomNumber}
                      onChange={setRoomNumber}
                      options={rooms.map((r) => ({ value: r, label: `Room ${r}` }))}
                      disabled={saving}
                    />
                  ) : (
                    <InfoBanner tone="info" description="No rooms yet — add beds first, or record this as a common-area item." />
                  ))}
              </>
            )}
            <Input
              label="Item name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Study table, Ceiling fan, Mattress"
              maxLength={80}
              error={nameError}
              disabled={saving}
              required
            />
            <div className="grid grid-cols-1 gap-4 min-[400px]:grid-cols-2">
              <Dropdown label="Category" value={category} onChange={(v) => setCategory(v as AssetCategory)} options={CATEGORY_OPTIONS} disabled={saving} />
              <Input
                label="Quantity"
                inputMode="numeric"
                leading={<Hash />}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                error={qtyError}
                disabled={saving}
              />
            </div>
            <div className="space-y-1.5">
              <span className="text-[13px] font-semibold text-ink-2">Condition</span>
              <FilterChips<AssetCondition>
                options={CONDITIONS.map((c) => ({ value: c, label: ASSET_CONDITION_LABELS[c] }))}
                value={condition}
                onChange={setCondition}
              />
            </div>
            {editing && condition !== asset.condition && (
              <Input
                label="What happened? (optional)"
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
                placeholder="e.g. Leg broken during move-out"
                maxLength={200}
                disabled={saving}
              />
            )}
          </div>

          <SectionCard title="Purchase & warranty" icon="calendar" bodyClassName="space-y-4">
            <div className="grid grid-cols-1 gap-4 min-[400px]:grid-cols-2">
              <Input label="Purchase date" type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} disabled={saving} />
              <Input
                label="Warranty until"
                type="date"
                value={warrantyUntil}
                onChange={(e) => setWarrantyUntil(e.target.value)}
                error={warrantyError}
                disabled={saving}
              />
            </div>
            {ws === 'expiring' && <InfoBanner tone="warning" description="Warranty ends within 30 days — raise any claim soon." />}
            {ws === 'expired' && <InfoBanner tone="info" description="Warranty has ended." />}
          </SectionCard>

          <Textarea
            label="Notes (optional)"
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={300}
            disabled={saving}
          />

          {editing && asset.history.length > 0 && (
            <SectionCard title="History" icon="clock">
              <ul className="divide-y divide-line">
                {[...asset.history].reverse().map((h, i) => {
                  const t = historyText(h);
                  return (
                    <li key={`${h.at}-${i}`}>
                      <ActivityRow
                        icon={t.icon}
                        tint={t.tint}
                        title={t.title}
                        subtitle={`${h.byRole === 'staff' ? 'Staff' : 'Owner'}${h.note ? ` · ${h.note}` : ''}`}
                        trailing={<span className="font-mono-numbers">{formatDateIN(new Date(h.at))}</span>}
                      />
                    </li>
                  );
                })}
              </ul>
            </SectionCard>
          )}

          {editing && (
            <Button type="button" variant="ghost" className="w-full text-danger-ink hover:bg-danger-bg" onClick={() => setConfirmDelete(true)} disabled={saving}>
              <Trash2 className="h-4 w-4" /> Remove from inventory
            </Button>
          )}
        </form>
      </Drawer>
      <ConfirmDialog
        open={confirmDelete}
        title="Remove this item?"
        message="It disappears from the inventory list, but its history is kept for your records."
        confirmLabel="Remove"
        busy={saving}
        onConfirm={remove}
        onCancel={() => setConfirmDelete(false)}
      />
    </>
  );
}

