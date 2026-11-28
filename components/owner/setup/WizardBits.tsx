'use client';

import React from 'react';
import { Check, Minus, Plus, type LucideIcon } from 'lucide-react';
import { IconTile, IconBubble, GlyphTile, type Icon3DName, type Tint } from '@/components/brand/Icon3D';

const ROUND_BTN =
  'grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white bg-white/90 text-brand-700 shadow-[var(--shadow-tile)] transition-colors press hover:bg-white hover:text-brand-800';

/** Violet check (selected) or empty ring (not selected). */
export function SelectMark({ selected, className = '' }: { selected: boolean; className?: string }) {
  return selected ? (
    <span
      aria-hidden="true"
      className={`grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[image:var(--grad-brand)] text-white shadow-[var(--shadow-brand)] ${className}`}
    >
      <Check className="h-3.5 w-3.5" strokeWidth={3} />
    </span>
  ) : (
    <span aria-hidden="true" className={`h-6 w-6 shrink-0 rounded-full border-2 border-line-strong bg-white ${className}`} />
  );
}

/** Glass section card with a 3D icon tile header — one per wizard block. */
export function StepCard({
  icon,
  glyph,
  tint = 'violet',
  title,
  subtitle,
  action,
  children,
}: {
  icon?: Icon3DName;
  glyph?: LucideIcon;
  tint?: Tint;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="app-card p-4 sm:p-5">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          {icon ? (
            <IconTile icon={icon} tint={tint} size={40} />
          ) : glyph ? (
            <GlyphTile icon={glyph} tone="peach" size={40} />
          ) : null}
          <div className="min-w-0">
            <h2 className="text-[16px] font-bold leading-snug tracking-[-0.015em] text-ink sm:text-[17px]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-[12.5px] font-medium leading-relaxed text-muted sm:text-[13px]">{subtitle}</p>}
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/** Single-choice tile (category / food plan): row on phones, column tile on sm+. */
export function ChoiceTile({
  selected,
  onClick,
  icon,
  tint,
  label,
  desc,
}: {
  selected: boolean;
  onClick: () => void;
  icon: Icon3DName | React.ReactNode;
  tint: Tint;
  label: string;
  desc: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`relative flex w-full min-h-[64px] items-center gap-3 rounded-2xl border p-3 text-left transition-all press sm:flex-col sm:items-start sm:gap-2.5 sm:p-3.5 ${
        selected
          ? 'border-brand-300 bg-brand-50 ring-1 ring-brand-300 shadow-[var(--shadow-tile)]'
          : 'border-white bg-white/70 shadow-[var(--shadow-tile)] hover:bg-white'
      }`}
    >
      <IconBubble icon={icon} tint={tint} size={42} />
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-bold leading-tight text-ink">{label}</span>
        <span className="mt-0.5 block text-xs font-medium leading-snug text-muted">{desc}</span>
      </span>
      <SelectMark selected={selected} className="sm:absolute sm:right-3 sm:top-3" />
    </button>
  );
}

/** Round white glass − / value / + stepper. */
export function RoundStepper({
  value,
  onDecrement,
  onIncrement,
  decrementLabel,
  incrementLabel,
}: {
  value: number;
  onDecrement: () => void;
  onIncrement: () => void;
  decrementLabel: string;
  incrementLabel: string;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <button type="button" onClick={onDecrement} aria-label={decrementLabel} className={ROUND_BTN}>
        <Minus className="h-4 w-4" strokeWidth={2.6} />
      </button>
      <span className="w-7 text-center text-[16px] font-extrabold font-mono-numbers text-ink">{value}</span>
      <button type="button" onClick={onIncrement} aria-label={incrementLabel} className={ROUND_BTN}>
        <Plus className="h-4 w-4" strokeWidth={2.6} />
      </button>
    </div>
  );
}
