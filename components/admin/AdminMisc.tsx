'use client';

import React from 'react';
import { Copy } from 'lucide-react';

/** Dot + label + value row used in the analytics legend. */
export function LegendRow({ dot, label, value }: { dot: string; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-ink-2">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 text-[13.5px] font-bold text-ink font-mono-numbers">{value}</span>
    </div>
  );
}

/** Small violet "Copy URL" pill for a resident's portal link. */
export function CopyLinkButton({
  onClick,
  className = '',
  disabled = false,
}: {
  onClick: () => void;
  className?: string;
  /** No stored pass token → there is no link to copy (never build /t/undefined). */
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={disabled ? 'This resident has no pass link yet' : undefined}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full bg-brand-100 px-3.5 text-xs font-bold text-brand-700 transition-colors hover:bg-brand-200/70 press disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
    >
      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{disabled ? 'No link' : 'Copy URL'}</span>
    </button>
  );
}
