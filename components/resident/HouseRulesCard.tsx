'use client';

import React, { useState } from 'react';
import { CheckCircle2, ScrollText } from 'lucide-react';
import { SectionCard } from '@/components/ui/dashboard-kit';
import { Button } from '@/components/ui/button';
import { formatDateIN } from '@/lib/utils';

/**
 * The PG's house rules for a resident (stay page + pass page). Until the
 * resident accepts the current version it is shown open with an "I accept"
 * step; afterwards it collapses to a one-line "accepted on …" with the rules a tap away.
 */
export function HouseRulesCard({
  rules,
  onAccept,
}: {
  rules: { version: number; lines: string[]; accepted: { version: number; at: string } | null; needsAcceptance: boolean };
  onAccept: (version: number) => Promise<void>;
}) {
  const [open, setOpen] = useState(rules.needsAcceptance);
  const [ticked, setTicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const updated = rules.needsAcceptance && (rules.accepted?.version ?? 0) > 0;

  return (
    <div id="house-rules" className="scroll-mt-24">
      <SectionCard
        title={rules.needsAcceptance ? (updated ? 'House rules were updated' : 'Accept the house rules') : 'House rules'}
        icon="doc"
        bodyClassName="space-y-3"
      >
        {!rules.needsAcceptance && rules.accepted && (
          <p className="flex items-center gap-2 text-[13px] font-semibold text-success-ink">
            <CheckCircle2 className="h-4 w-4" /> Accepted on {formatDateIN(new Date(rules.accepted.at))}
          </p>
        )}
        {rules.needsAcceptance && (
          <p className="text-[13px] font-medium text-ink-2">
            {updated ? 'Your PG changed its rules. Please read them and accept the new version.' : 'Please read your PG’s rules and accept them.'}
          </p>
        )}
        {open ? (
          <ol className="list-decimal space-y-1.5 pl-5 text-[13.5px] leading-relaxed text-ink">
            {rules.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ol>
        ) : (
          <button type="button" onClick={() => setOpen(true)} className="inline-flex h-11 items-center gap-1.5 text-[13px] font-bold text-brand-700 press">
            <ScrollText className="h-4 w-4" /> Read the rules ({rules.lines.length})
          </button>
        )}
        {rules.needsAcceptance && (
          <>
            <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-[13.5px] font-semibold text-ink">
              <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[var(--color-brand)]" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />
              I have read and accept these house rules.
            </label>
            <Button
              disabled={!ticked || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onAccept(rules.version);
                  setOpen(false);
                } catch {
                  /* the caller already told the user what went wrong */
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Saving…' : 'Accept house rules'}
            </Button>
          </>
        )}
      </SectionCard>
    </div>
  );
}
