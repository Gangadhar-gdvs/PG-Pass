import { rentDueDate } from '@/lib/utils';

/**
 * Should the monthly job create a rent bill for this resident for `nextPeriod`?
 *
 * Move-out keeps the tenant doc (deletedAt stays null so past residents remain
 * listed) but sets `moveOutDate` and vacates the bed — so `deletedAt == null`
 * alone is NOT "still living here". Pure + deterministic for unit testing.
 */
export type SkipReason = 'moved_out' | 'bed_not_theirs';

export function rentBillEligibility(args: {
  tenantId: string;
  tenant: { moveOutDate?: string | null };
  /** The tenant's bed as currently stored (undefined if it no longer exists). */
  bed?: { status?: string | null; tenantId?: string | null } | null;
  /** Billing period being generated, `YYYY-MM`. */
  nextPeriod: string;
}): { bill: true } | { bill: false; reason: SkipReason } {
  const { tenantId, tenant, bed, nextPeriod } = args;
  const periodStart = `${nextPeriod}-01`; // YYYY-MM-DD compares lexicographically

  // Moved out before the period begins → no bill for it.
  if (tenant.moveOutDate && tenant.moveOutDate < periodStart) {
    return { bill: false, reason: 'moved_out' };
  }

  // The bed is vacant or now belongs to someone else → this resident no longer
  // occupies it (covers legacy move-outs without a moveOutDate). Beds without a
  // recorded tenantId (legacy) are not treated as a mismatch.
  if (bed && (bed.status === 'vacant' || (bed.tenantId && bed.tenantId !== tenantId))) {
    return { bill: false, reason: 'bed_not_theirs' };
  }

  return { bill: true };
}

/**
 * The first bill created when a resident is added.
 *
 * - Period: the move-in month when it lies in the future (a booking made ahead
 *   of time is billed for the month they arrive, not the current one); the
 *   current month otherwise (a late entry for someone already living there).
 * - Due date: the period's normal due date, but never BEFORE the move-in date —
 *   otherwise a resident joining on the 28th with a due day of 5 would be
 *   "23 days overdue" (with late fees) the moment they're added.
 *
 * Pure: `currentPeriod` (YYYY-MM, IST) is passed in. `moveInDate` is a
 * validated YYYY-MM-DD; both compare lexicographically.
 */
export function firstBillFor(
  currentPeriod: string,
  moveInDate: string,
  rentDueDay?: number
): { period: string; dueDate: string } {
  const moveInPeriod = moveInDate.slice(0, 7);
  const period = moveInPeriod > currentPeriod ? moveInPeriod : currentPeriod;
  const normalDue = rentDueDate(period, rentDueDay);
  return { period, dueDate: moveInDate > normalDue ? moveInDate : normalDue };
}

/**
 * Order a resident's bills for the pass page, whose FIRST entry is the bill it
 * shows, pays (UPI) and claims against. Most relevant first:
 *   1. the OLDEST unpaid bill up to the current month (clear arrears first);
 *   2. else the current month's bill (or the latest past one);
 *   3. never a cancelled bill or next month's pre-generated bill while (1)/(2) exist.
 * The rest follow newest-first. Pure — `currentPeriod` (YYYY-MM, IST) is passed in.
 */
export function orderBillsForPortal<T extends { period?: string; status?: string }>(
  bills: T[],
  currentPeriod: string
): T[] {
  const byNewest = [...bills].sort((a, b) => (b.period || '').localeCompare(a.period || ''));
  const eligible = byNewest.filter((b) => b.status !== 'cancelled' && (b.period || '') <= currentPeriod);
  const unpaid = eligible.filter((b) => b.status !== 'paid');
  const focus = unpaid.length ? unpaid[unpaid.length - 1] : eligible[0];
  return focus ? [focus, ...byNewest.filter((b) => b !== focus)] : byNewest;
}
