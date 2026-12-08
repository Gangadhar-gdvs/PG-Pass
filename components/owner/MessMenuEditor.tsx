'use client';

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Save } from 'lucide-react';
import { useAsyncData, fetchJson } from '@/hooks/useAsyncData';
import { apiPut } from '@/lib/client/api';
import { errorMessage } from '@/lib/utils';
import { DAY_LABEL, MEAL_LABEL, MENU_DAYS, MENU_MEALS, MENU_TEXT_MAX, todayMenuDay, type MenuDay, type WeeklyMenu } from '@/lib/messMenu';
import { FilterChips, SectionCard } from '@/components/ui/dashboard-kit';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Weekly mess menu for the PG selected in the switcher (roadmap, 8 Dec 2026).
 * Owners edit (one day at a time — phone-friendly); staff see it read-only.
 * Residents see today's meals on their stay page.
 */
export function MessMenuEditor({ propertyId, canEdit }: { propertyId: string; canEdit: boolean }) {
  const { data, loading, error, reload } = useAsyncData(
    () => fetchJson<{ menu: WeeklyMenu; note: string; updatedAt: string | null }>(`/api/mess-menu?propertyId=${encodeURIComponent(propertyId)}`),
    [propertyId]
  );
  // Local edits for the loaded menu ("adjust state during render", no effect).
  const [edits, setEdits] = useState<{ base: typeof data; menu: WeeklyMenu; note: string } | null>(null);
  if (data && edits?.base !== data) setEdits({ base: data, menu: structuredClone(data.menu), note: data.note });
  const [day, setDay] = useState<MenuDay>(() => todayMenuDay());
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!edits || saving) return;
    setSaving(true);
    try {
      await apiPut(`/api/mess-menu?propertyId=${encodeURIComponent(propertyId)}`, { days: edits.menu, note: edits.note });
      toast.success('Mess menu saved — residents see it on their stay page');
      reload();
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not save the menu'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SectionCard title="Weekly mess menu" icon="calendar" bodyClassName="space-y-3">
      {loading && !edits ? (
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : error ? (
        <LoadError message="Couldn't load the menu." onRetry={reload} />
      ) : edits ? (
        <>
          <FilterChips options={MENU_DAYS.map((d) => ({ value: d, label: DAY_LABEL[d] }))} value={day} onChange={setDay} />
          <div className="grid gap-3 sm:grid-cols-2">
            {MENU_MEALS.map((m) => (
              <Input
                key={`${day}-${m}`}
                label={MEAL_LABEL[m]}
                value={edits.menu[day][m]}
                maxLength={MENU_TEXT_MAX}
                readOnly={!canEdit}
                placeholder={canEdit ? 'e.g. Idli, sambar, chutney' : '—'}
                onChange={(e) => {
                  const menu = structuredClone(edits.menu);
                  menu[day][m] = e.target.value;
                  setEdits({ ...edits, menu });
                }}
              />
            ))}
          </div>
          <Input
            label="Note for residents (optional)"
            value={edits.note}
            maxLength={300}
            readOnly={!canEdit}
            placeholder={canEdit ? 'e.g. Sunday special lunch · Dinner 8–10 pm' : ''}
            onChange={(e) => setEdits({ ...edits, note: e.target.value })}
          />
          {canEdit && (
            <Button onClick={save} disabled={saving} className="w-full sm:w-auto">
              <Save className="h-4 w-4" />
              <span>{saving ? 'Saving…' : 'Save menu'}</span>
            </Button>
          )}
        </>
      ) : null}
    </SectionCard>
  );
}
