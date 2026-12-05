import { describe, it, expect, vi } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { planEndText, planOf } from '@/components/admin/PlanBadge';

vi.mock('@/lib/server/firebase-admin', () => ({ adminDb: {}, adminAuth: {} }));

const NOW = Date.UTC(2026, 11, 5, 6, 30); // 5 Dec 2026, 12:00 IST
const DAY = 86_400_000;

describe('admin plan display', () => {
  it('a missing or unknown plan is Free, with Free limits and no end date', () => {
    for (const plan of [undefined, 'enterprise' as never]) {
      const p = planOf({ plan }, NOW);
      expect(p).toMatchObject({ tier: 'free', label: 'Free', paid: false, endsAt: null, expired: false, maxBeds: 20 });
      expect(planEndText(p)).toBe('');
    }
  });

  it('a paid plan shows its end date, warns in the last week, and flags expiry', () => {
    const iso = (days: number) => new Date(NOW + days * DAY).toISOString();
    expect(planEndText(planOf({ plan: 'growth', subscriptionExpiresAt: iso(41) }, NOW))).toMatch(/^Until \d{2}\/\d{2}\/2027$/);
    expect(planEndText(planOf({ plan: 'pro', subscriptionExpiresAt: iso(3) }, NOW))).toBe('Ends in 3 days');
    expect(planEndText(planOf({ plan: 'pro', subscriptionExpiresAt: iso(1) }, NOW))).toBe('Ends in 1 day');
    const old = planOf({ plan: 'growth', subscriptionExpiresAt: iso(-10) }, NOW);
    expect(old.expired).toBe(true);
    expect(planEndText(old)).toMatch(/^Expired \d{2}\/\d{2}\/2026$/);
    expect(planEndText(planOf({ plan: 'growth' }, NOW))).toBe('No end date');
  });

  it('the owner’s own bed limit wins over the plan default', () => {
    expect(planOf({ plan: 'growth' }, NOW).maxBeds).toBe(100);
    expect(planOf({ plan: 'growth', maxBeds: 150 }, NOW).maxBeds).toBe(150);
  });

  it('toAdminOwner sends the plan end date as ISO (a raw Timestamp is unreadable in the browser)', async () => {
    const { toAdminOwner } = await import('@/lib/server/services/adminOverview.service');
    const ends = new Date(NOW + 30 * DAY);
    const { owner } = toAdminOwner({ id: 'o1', pgName: 'Sri Sai', plan: 'growth', subscriptionExpiresAt: Timestamp.fromDate(ends) });
    expect(owner.subscriptionExpiresAt).toBe(ends.toISOString());
    // Survives the JSON hop to the browser and reads back as the same plan end.
    const roundTrip = JSON.parse(JSON.stringify(owner));
    expect(planOf(roundTrip, NOW).endsAt?.getTime()).toBe(ends.getTime());
    expect(toAdminOwner({ id: 'o2', pgName: 'X' }).owner.subscriptionExpiresAt).toBeUndefined();
  });
});
