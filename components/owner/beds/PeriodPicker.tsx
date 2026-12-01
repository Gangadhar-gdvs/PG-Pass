'use client';

import React from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { labelPeriod, shiftPeriod } from './bedStatus';

const arrowClass =
  'grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white bg-white text-brand-700 shadow-[0_8px_18px_-10px_rgba(70,40,160,0.45)] transition-colors hover:bg-brand-50 press';

/**
 * Billing-month navigator: ‹ arrows, a tappable month label that opens the OS
 * month picker (transparent `<input type="month">` overlay), and a "jump to
 * current month" link. Future months are not selectable.
 */
export function PeriodPicker({
  value,
  current,
  onChange,
}: {
  /** Selected period, `YYYY-MM`. */
  value: string;
  /** The current billing period (upper bound). */
  current: string;
  onChange: (period: string) => void;
}) {
  const isCurrent = value === current;
  return (
    <div className="app-card flex items-center justify-between gap-2 rounded-full p-1.5">
      <button
        type="button"
        onClick={() => onChange(shiftPeriod(value, -1))}
        className={arrowClass}
        aria-label="Previous month"
      >
        <ChevronLeft className="h-5 w-5" />
      </button>
      <div className="flex min-w-0 flex-col items-center text-center">
        <label className="relative inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 py-1.5 transition-colors hover:bg-brand-50">
          <CalendarDays className="h-4 w-4 shrink-0 text-brand" />
          <span className="font-mono-numbers text-[15px] font-extrabold tracking-[-0.01em] text-ink">
            {labelPeriod(value)}
          </span>
          <input
            type="month"
            value={value}
            max={current}
            onChange={(e) => {
              // <input type="month"> emits YYYY-MM — exactly our period format.
              if (e.target.value && e.target.value <= current) onChange(e.target.value);
            }}
            aria-label="Select billing month"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </label>
        {!isCurrent && (
          <button
            type="button"
            onClick={() => onChange(current)}
            className="block rounded-full px-2 text-[11.5px] font-bold text-brand-700 hover:underline"
          >
            Jump to current month
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => onChange(shiftPeriod(value, 1))}
        disabled={isCurrent}
        className={`${arrowClass} disabled:pointer-events-none disabled:opacity-40`}
        aria-label="Next month"
      >
        <ChevronRight className="h-5 w-5" />
      </button>
    </div>
  );
}
