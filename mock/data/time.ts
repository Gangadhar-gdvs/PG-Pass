/**
 * Real-time-based helpers so the seed reflects a live system "as of now" rather
 * than frozen/random constants. Everything derives from the actual current date
 * when the seed runs, so rent periods, due dates, and overdue ages are always
 * realistic relative to today.
 *
 * NOTE: uses `firebase-admin`'s Timestamp (server SDK) because the seed writes
 * through the Admin SDK to the local emulator.
 */
import { Timestamp } from 'firebase-admin/firestore';

export function now(): Timestamp {
  return Timestamp.now();
}

/** A Timestamp `days` in the past (negative) or future (positive) from now. */
export function daysFromNow(days: number): Timestamp {
  return Timestamp.fromMillis(Date.now() + days * 24 * 60 * 60 * 1000);
}

/** YYYY-MM for the current calendar month. */
export function currentPeriod(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** YYYY-MM shifted by `delta` months (e.g. -1 = last month). */
export function shiftPeriod(period: string, delta: number): string {
  const [y, m] = period.split('-').map(Number);
  const dd = new Date(y, m - 1 + delta, 1);
  return `${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, '0')}`;
}

/** YYYY-MM-DD for `period` on a given day of month (clamped 1–28). */
export function dueDate(period: string, day = 5): string {
  const d = Math.min(28, Math.max(1, day));
  return `${period}-${String(d).padStart(2, '0')}`;
}

/** YYYY-MM-DD `days` ago. */
export function isoDaysAgo(days: number): string {
  const d = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
