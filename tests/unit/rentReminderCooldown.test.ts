import { describe, it, expect } from 'vitest';
import { canSendReminder, REMINDER_COOLDOWN_MS } from '@/lib/server/services/rent.service';

describe('canSendReminder — rent reminder idempotency guard', () => {
  const now = 1_700_000_000_000; // fixed "now" so tests are deterministic

  it('allows the first-ever reminder (no lastRemindedAt stamp)', () => {
    expect(canSendReminder(undefined, now)).toBe(true);
    expect(canSendReminder(0, now)).toBe(true); // unparseable stamp → treated as never reminded
  });

  it('throttles a resend within the cooldown window (double-click / retry / bulk re-run)', () => {
    const justNow = now - 60 * 1000; // 1 minute ago
    expect(canSendReminder(justNow, now)).toBe(false);

    const almostElapsed = now - (REMINDER_COOLDOWN_MS - 1);
    expect(canSendReminder(almostElapsed, now)).toBe(false);
  });

  it('allows a legitimate re-reminder once the cooldown has elapsed', () => {
    const elapsed = now - REMINDER_COOLDOWN_MS;
    expect(canSendReminder(elapsed, now)).toBe(true);

    const yesterday = now - 24 * 60 * 60 * 1000;
    expect(canSendReminder(yesterday, now)).toBe(true);
  });

  it('cooldownMs = 0 forces a send regardless of the last reminder', () => {
    const justNow = now - 1000;
    expect(canSendReminder(justNow, now, 0)).toBe(true);
  });

  it('accepts Firestore Timestamp ({toDate}/{seconds}) and Date stamps, not just numbers', () => {
    const justNowMs = now - 1000;
    expect(canSendReminder({ toDate: () => new Date(justNowMs) }, now)).toBe(false);
    expect(canSendReminder({ seconds: Math.floor(justNowMs / 1000) }, now)).toBe(false);
    expect(canSendReminder(new Date(justNowMs), now)).toBe(false);

    const oldMs = now - 2 * REMINDER_COOLDOWN_MS;
    expect(canSendReminder({ toDate: () => new Date(oldMs) }, now)).toBe(true);
    expect(canSendReminder(new Date(oldMs), now)).toBe(true);
  });
});
