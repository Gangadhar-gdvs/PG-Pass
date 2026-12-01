'use client';

import { sendPasswordResetEmail } from 'firebase/auth';
import { getPanelAuth } from '@/lib/firebase';
import type { AuthPanel } from '@/lib/constants/limits';
import { validateEmail } from '@/lib/security';

/** Neutral copy — never reveals whether an account exists for the email. */
export const PASSWORD_RESET_SENT =
  "If an account exists for that email, we've sent a password reset link. Check your inbox (and spam folder).";

/**
 * Send a Firebase password-reset email (free, no third-party provider).
 * Resolves to `{ ok: true }` for both existing and unknown accounts so the UI
 * can't be used to discover which emails are registered; only input/rate/
 * network problems come back as a friendly `error`.
 */
export async function requestPasswordReset(
  panel: AuthPanel,
  email: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const ev = validateEmail(email);
  if (!ev.valid) {
    return { ok: false, error: 'Enter your email address above first, then tap "Forgot password?".' };
  }
  try {
    await sendPasswordResetEmail(getPanelAuth(panel, 0), ev.cleaned);
    return { ok: true };
  } catch (e: unknown) {
    const code = (e as { code?: string })?.code || '';
    if (code === 'auth/user-not-found') return { ok: true }; // neutral
    if (code === 'auth/invalid-email' || code === 'auth/missing-email') {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    if (code === 'auth/too-many-requests') {
      return { ok: false, error: 'Too many requests. Please wait a few minutes and try again.' };
    }
    if (code === 'auth/network-request-failed') {
      return { ok: false, error: "Couldn't reach PGPass. Check your internet connection and try again." };
    }
    return {
      ok: false,
      error: "We couldn't send the reset email right now. Please try again or contact the PG administrator.",
    };
  }
}
