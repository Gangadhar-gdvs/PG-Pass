'use client';

import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { Plus, Save, X } from 'lucide-react';
import { useAsyncData, fetchJson } from '@/hooks/useAsyncData';
import { apiPut } from '@/lib/client/api';
import { errorMessage } from '@/lib/utils';
import {
  CUSTOM_RULES_MAX,
  RULE_CATALOG,
  RULE_CATEGORY_LABEL,
  RULE_TEXT_MAX,
  type HouseRules,
  type RuleCategory,
  type RuleTimings,
} from '@/lib/houseRules';
import { SectionCard } from '@/components/ui/dashboard-kit';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { LoadError } from '@/components/ui/load-error';
import { Skeleton } from '@/components/ui/skeleton';

const TIME_FIELDS: Array<{ key: keyof RuleTimings; label: string }> = [
  { key: 'gateClose', label: 'Main gate closes at' },
  { key: 'visitorsFrom', label: 'Visitors from' },
  { key: 'visitorsTo', label: 'Visitors until' },
  { key: 'quietFrom', label: 'Quiet hours from' },
  { key: 'quietTo', label: 'Quiet hours until' },
];
const CATEGORIES = Object.keys(RULE_CATEGORY_LABEL) as RuleCategory[];

/**
 * House rules & terms for the PG selected in the switcher (8 Dec 2026): set
 * timings, tick rules from the defaults (common ones pre-ticked), add your own.
 * Every save is a new version that residents must accept (new joiners before
 * sending a request; current residents in their app / pass page).
 */
export function HouseRulesEditor({ propertyId }: { propertyId: string }) {
  const { data, loading, error, reload } = useAsyncData(
    () => fetchJson<HouseRules & { lines: string[] }>(`/api/house-rules?propertyId=${encodeURIComponent(propertyId)}`),
    [propertyId]
  );
  const [draft, setDraft] = useState<{ base: typeof data; selected: Set<string>; custom: string[]; timings: RuleTimings } | null>(null);
  if (data && draft?.base !== data) {
    setDraft({ base: data, selected: new Set(data.selected), custom: [...data.custom], timings: { ...data.timings } });
  }
  const [newRule, setNewRule] = useState('');
  const [saving, setSaving] = useState(false);

  if (loading && !draft) return <Skeleton className="h-72 w-full rounded-3xl" />;
  if (error) return <LoadError message="Couldn't load your house rules." onRetry={reload} />;
  if (!draft || !data) return null;

  const toggle = (id: string) => {
    const selected = new Set(draft.selected);
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    setDraft({ ...draft, selected });
  };
  const addCustom = () => {
    const t = newRule.trim();
    if (!t || draft.custom.length >= CUSTOM_RULES_MAX) return;
    setDraft({ ...draft, custom: [...draft.custom, t.slice(0, RULE_TEXT_MAX)] });
    setNewRule('');
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await apiPut<{ version: number }>(`/api/house-rules?propertyId=${encodeURIComponent(propertyId)}`, {
        selected: [...draft.selected],
        custom: draft.custom,
        timings: Object.fromEntries(Object.entries(draft.timings).filter(([, v]) => v)),
      });
      toast.success(
        res.version === 1
          ? 'House rules saved. New residents accept them before joining; current residents are asked in their app.'
          : `House rules updated (version ${res.version}). Residents will be asked to accept the new version.`
      );
      reload();
    } catch (e: unknown) {
      toast.error(errorMessage(e, 'Could not save the house rules'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SectionCard title="House rules & timings" icon="doc" bodyClassName="space-y-5">
      <p className="text-[13px] font-medium text-muted">
        {data.version === 0
          ? 'Not published yet — common rules are pre-ticked. Review, add your own, and save. Residents must accept them before joining.'
          : `Version ${data.version}${data.updatedAt ? ` · saved ${new Date(data.updatedAt).toLocaleDateString('en-IN')}` : ''}. Saving a change asks every resident to accept it again.`}
      </p>

      <div>
        <h4 className="mb-2 text-[13px] font-bold text-ink-2">Timings</h4>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {TIME_FIELDS.map((f) => (
            <Input
              key={f.key}
              type="time"
              label={f.label}
              value={draft.timings[f.key] ?? ''}
              onChange={(e) => setDraft({ ...draft, timings: { ...draft.timings, [f.key]: e.target.value || undefined } })}
            />
          ))}
        </div>
        <p className="mt-1.5 text-[12px] font-medium text-muted">Leave a time empty to leave it out.</p>
      </div>

      {CATEGORIES.map((cat) => (
        <fieldset key={cat}>
          <legend className="mb-1.5 text-[13px] font-bold text-ink-2">{RULE_CATEGORY_LABEL[cat]}</legend>
          <div className="space-y-1">
            {RULE_CATALOG.filter((r) => r.category === cat).map((r) => (
              <label key={r.id} className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-xl px-1 py-1.5 text-[13.5px] font-medium text-ink hover:bg-white/60">
                <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-brand)]" checked={draft.selected.has(r.id)} onChange={() => toggle(r.id)} />
                <span>{r.text}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}

      <div>
        <h4 className="mb-1.5 text-[13px] font-bold text-ink-2">Your own rules</h4>
        {draft.custom.length > 0 && (
          <ul className="mb-2 space-y-1.5">
            {draft.custom.map((c, i) => (
              <li key={`${i}-${c}`} className="well flex items-start gap-2 px-3 py-2 text-[13.5px] font-medium text-ink">
                <span className="min-w-0 flex-1 break-words">{c}</span>
                <button
                  type="button"
                  aria-label={`Remove rule: ${c}`}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted hover:text-danger press"
                  onClick={() => setDraft({ ...draft, custom: draft.custom.filter((_, j) => j !== i) })}
                >
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            addCustom();
          }}
        >
          <Input
            aria-label="New rule"
            value={newRule}
            maxLength={RULE_TEXT_MAX}
            placeholder="e.g. Laundry machines can be used 7 am – 9 pm"
            onChange={(e) => setNewRule(e.target.value)}
          />
          <Button type="submit" variant="outline" disabled={!newRule.trim() || draft.custom.length >= CUSTOM_RULES_MAX}>
            <Plus className="h-4 w-4" />
            <span>Add rule</span>
          </Button>
        </form>
      </div>

      <Button onClick={save} disabled={saving} className="w-full sm:w-auto">
        <Save className="h-4 w-4" />
        <span>{saving ? 'Saving…' : data.version === 0 ? 'Publish house rules' : 'Save changes'}</span>
      </Button>
    </SectionCard>
  );
}
