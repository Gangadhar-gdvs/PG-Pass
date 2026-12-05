'use client';

import React from 'react';
import { Check } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { IconTile, type Icon3DName, type Tint } from '@/components/brand/Icon3D';

/** Green gradient check used in plan feature lists. */
export function FeatureCheck() {
  return (
    <span
      aria-hidden="true"
      className="mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#4FD69C_0%,#17A06B_100%)] text-white shadow-[0_4px_8px_-4px_rgba(23,160,107,0.6)]"
    >
      <Check className="h-3 w-3" strokeWidth={3.2} />
    </span>
  );
}

/**
 * Glass plan card. The owner's CURRENT plan gets a violet gradient border; the
 * rest are plain glass with a hover lift.
 */
export function PlanCard({
  icon,
  tint,
  name,
  price,
  period,
  blurb,
  features,
  current,
  badge,
  action,
}: {
  icon: Icon3DName;
  tint: Tint;
  name: string;
  price: string;
  period: string;
  blurb: string;
  features: string[];
  current: boolean;
  badge?: React.ReactNode;
  action: React.ReactNode;
}) {
  const body = (
    <div
      className={`flex h-full flex-col justify-between p-5 sm:p-6 ${
        current ? 'rounded-[20px] bg-[linear-gradient(180deg,#FFFFFF_0%,#F8F4FF_100%)]' : ''
      }`}
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <IconTile icon={icon} tint={tint} size={40} />
          {badge}
        </div>
        <div>
          <h3 className="text-[17px] font-extrabold tracking-[-0.015em] text-ink">{name}</h3>
          <div className="mt-1.5 flex items-baseline gap-1">
            <span className="font-mono-numbers text-[32px] font-extrabold leading-none tracking-[-0.03em] text-ink">
              {price}
            </span>
            <span className="text-[13px] font-semibold text-muted">{period}</span>
          </div>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">{blurb}</p>
        </div>
        <ul className="space-y-2.5 border-t border-line pt-4">
          {features.map((f) => (
            <li key={f} className="flex items-start gap-2.5 text-[13px] font-medium text-ink-2">
              <FeatureCheck />
              <span>{f}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="pt-6">{action}</div>
    </div>
  );

  if (current) {
    return (
      <div className="h-full rounded-[22px] bg-[image:var(--grad-brand)] p-[2px] shadow-[0_24px_48px_-22px_rgba(106,43,234,0.6)]">
        {body}
      </div>
    );
  }
  return <div className="app-card lift h-full">{body}</div>;
}

export const ActiveBadge = () => (
  <Badge variant="paid" dot className="shrink-0">
    Active
  </Badge>
);

/** Selectable billing-cycle option (radio-style card). */
export function CycleOption({
  active,
  onClick,
  title,
  price,
  extra,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  price: string;
  extra?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`relative flex min-h-[76px] flex-col justify-center rounded-2xl border-2 p-3.5 text-left transition-all press ${
        active
          ? 'border-brand bg-brand-50 shadow-[0_12px_24px_-16px_rgba(106,43,234,0.8)]'
          : 'border-transparent bg-white/80 shadow-[0_8px_18px_-12px_rgba(70,40,160,0.35)] hover:border-brand-200'
      }`}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={`grid h-4.5 w-4.5 place-items-center rounded-full border-2 ${
              active ? 'border-brand bg-[image:var(--grad-brand)]' : 'border-line-strong bg-white'
            }`}
          >
            {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
          </span>
          <span className={`text-[13px] font-bold ${active ? 'text-brand-700' : 'text-ink-2'}`}>{title}</span>
        </span>
        {extra}
      </span>
      <span className="mt-1.5 block font-mono-numbers text-[17px] font-extrabold tracking-[-0.02em] text-ink">
        {price}
      </span>
    </button>
  );
}
