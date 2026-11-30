'use client';

import React from 'react';
import { Check } from 'lucide-react';
import { validatePassword } from '@/lib/security';

/**
 * Compact live requirement checklist shown below signup password inputs.
 * Fits in a single wrapped row so it never forces vertical scroll on auth cards.
 */
export function PasswordStrength({ password }: { password: string }) {
  const { checks } = validatePassword(password, 'signup');
  const metCount = checks.filter((c) => c.met).length;
  const started = password.length > 0;

  return (
    <div className="space-y-1.5 pt-0.5" aria-live="polite">
      <div className="grid grid-cols-5 gap-1" aria-hidden="true">
        {checks.map((c, idx) => (
          <span
            key={c.id}
            className={`h-1 rounded-full transition-colors ${
              idx < metCount
                ? metCount === checks.length
                  ? 'bg-success'
                  : metCount >= 3
                    ? 'bg-brand'
                    : 'bg-warning'
                : 'bg-lilac-2'
            }`}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {checks.map((c) => (
          <span
            key={c.id}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
              c.met
                ? 'bg-success-bg text-success-ink'
                : started
                  ? 'bg-lilac text-ink-2'
                  : 'bg-lilac text-muted'
            }`}
          >
            {c.met && <Check className="h-2.5 w-2.5" strokeWidth={3} aria-hidden="true" />}
            <span>{c.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
