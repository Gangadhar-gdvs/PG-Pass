'use client';

import React from 'react';
import { Badge } from '@/components/ui/badge';
import { PLAN_LIMITS } from '@/lib/constants/limits';
import { PLAN_TIER, type PlanTier } from '@/lib/constants/status';
import { formatDateIN, tsToDate } from '@/lib/utils';
import type { Owner } from '@/types';

const DAY = 86_400_000;
export const PLAN_LABEL: Record<PlanTier, string> = { free: 'Free', growth: 'Growth', pro: 'Pro' };
const PLAN_VARIANT: Record<PlanTier, 'neutral' | 'brand' | 'amber'> = { free: 'neutral', growth: 'brand', pro: 'amber' };

export interface PlanInfo {
  tier: PlanTier;
  label: string;
  paid: boolean;
  /** End of the paid period (manual renewal), if one was recorded. */
  endsAt: Date | null;
  expired: boolean;
  /** Whole days until it ends (negative once expired). */
  daysLeft: number | null;
  maxBeds: number;
}

/** The owner's plan as the admin console shows it. `now` comes from the caller (no clock reads in render). */
export function planOf(owner: Pick<Owner, 'plan' | 'subscriptionExpiresAt' | 'maxBeds'>, now: number): PlanInfo {
  const tier: PlanTier = (Object.values(PLAN_TIER) as string[]).includes(owner.plan ?? '') ? (owner.plan as PlanTier) : 'free';
  const paid = tier !== PLAN_TIER.FREE;
  const endsAt = paid ? tsToDate(owner.subscriptionExpiresAt ?? null) : null;
  const daysLeft = endsAt ? Math.ceil((endsAt.getTime() - now) / DAY) : null;
  return {
    tier,
    label: PLAN_LABEL[tier],
    paid,
    endsAt,
    expired: daysLeft !== null && daysLeft < 0,
    daysLeft,
    maxBeds: owner.maxBeds ?? PLAN_LIMITS[tier].maxBeds,
  };
}

/** "Until 15/01/2027" · "Ends in 3 days" · "Expired 02/11/2026" · "No end date" · "" for Free. */
export function planEndText(p: PlanInfo): string {
  if (!p.paid) return '';
  if (!p.endsAt || p.daysLeft === null) return 'No end date';
  const date = formatDateIN(p.endsAt);
  if (p.expired) return `Expired ${date}`;
  if (p.daysLeft === 0) return 'Ends today';
  if (p.daysLeft <= 7) return `Ends in ${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'}`;
  return `Until ${date}`;
}

/** Plan pill — Free (grey) · Growth (violet) · Pro (amber); red when a paid plan has expired. */
export function PlanBadge({ plan, className = '' }: { plan: PlanInfo; className?: string }) {
  return (
    <Badge variant={plan.expired ? 'danger' : PLAN_VARIANT[plan.tier]} className={className}>
      {plan.label} plan{plan.expired ? ' · expired' : ''}
    </Badge>
  );
}
