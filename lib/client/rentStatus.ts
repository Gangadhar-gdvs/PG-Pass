/** Minimal shape — works for RentRecord and the bank-CSV reconcilable record. */
type RecordLike = {
  status?: string | null;
  amountDuePaise?: number | null;
  amountPaidPaise?: number | null;
};

/**
 * True when a rent record still has money owed on it. `paid` bills are settled
 * and `cancelled` bills (voided after a move-out) are never owed — both must be
 * excluded from "confirm all", reminders and reconciliation.
 */
export function isOwed(r: RecordLike | null | undefined): boolean {
  return !!r && r.status !== 'paid' && r.status !== 'cancelled';
}

/** Outstanding balance in paise (`due − paid`, never negative; 0 when not owed). */
export function balanceDuePaise(r: RecordLike | null | undefined): number {
  if (!isOwed(r)) return 0;
  return Math.max(0, (r!.amountDuePaise ?? 0) - (r!.amountPaidPaise ?? 0));
}
