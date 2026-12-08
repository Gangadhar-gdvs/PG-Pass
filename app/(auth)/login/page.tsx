'use client';

import React, { useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AlertCircle, ArrowRight, Lock, Mail } from 'lucide-react';
import {
  signInWithPopup,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import { getPanelAuth, getStagingLoginAuth } from '@/lib/firebase';
import { PanelSlot, panelForRole } from '@/lib/constants/limits';
import {
  installPanelFetchInterceptor,
  pickNextFreeSlot,
  setTabSlot,
  withSlotParam,
} from '@/lib/client/tabSession';
import { reportClientError } from '@/lib/client/logger';
import { errorMessage, apiErrorMessage } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InfoBanner } from '@/components/ui/dashboard-kit';
import { AuthShell, AuthLoader } from '@/components/brand/AuthShell';
import { Icon3D } from '@/components/brand/Icon3D';
import { PasswordStrength } from '@/components/auth/PasswordStrength';
import { validateEmail, validatePassword } from '@/lib/security';
import toast from 'react-hot-toast';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { requestPasswordReset, PASSWORD_RESET_SENT } from '@/lib/client/passwordReset';

/** A failure reported by our own session endpoint (or the takeover prompt) —
 *  its message is already user-facing, so show it instead of a generic one. */
class SessionError extends Error {}

/** Narrow an unknown caught value to the Firebase auth error `code` string. */
function authErrorCode(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e) {
    const c = (e as { code?: unknown }).code;
    if (typeof c === 'string') return c;
  }
  return '';
}

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isExpired = searchParams.get('expired') === 'true';
  const wasKicked = searchParams.get('kicked') === '1';
  const wasIdle = searchParams.get('idle') === '1';
  // Only same-site paths: `?from=//evil.example` or `?from=https://…` would
  // otherwise send a freshly signed-in user off-site (open redirect).
  const rawFrom = searchParams.get('from') || '';
  const from = /^\/(?![\/\\])/.test(rawFrom) && !rawFrom.startsWith('/login') ? rawFrom : '/dashboard';

  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState('');
  const [resetNotice, setResetNotice] = useState('');
  const [resetSending, setResetSending] = useState(false);
  // True from the moment the session is established until the destination page
  // takes over. Keeps a full-screen loader on top of the (now stale) login form
  // so the user never stares at the old page during the server round-trip.
  const [redirecting, setRedirecting] = useState(false);
  const [askConfirm, confirmDialogEl] = useConfirm();

  React.useEffect(() => {
    installPanelFetchInterceptor();
  }, []);

  // Exchange Firebase ID token for httpOnly session cookie. Runs only AFTER
  // Firebase has verified the user's credentials, so the "log out other device"
  // prompt is shown exclusively to an authenticated user — never before.
  const establishSession = async (
    user: User,
    authInstance: Auth,
    loginSlot: PanelSlot | null,
    takeover = false,
    emailCreds?: { email: string; password: string }
  ) => {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken,
        mode: 'login',
        takeover,
        slot: loginSlot ?? undefined,
        device: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
      }),
    });

    // Single-active-session: account is already signed in elsewhere. Only now —
    // post-authentication — do we offer to log the other device out.
    if (res.status === 409) {
      const data = await res.json().catch(() => ({}));
      if (data.code === 'ACTIVE_SESSION_EXISTS' && !takeover) {
        const proceed = await askConfirm({
          title: 'Signed in on another device',
          message: 'Only one active session is allowed. Log in here and sign out the other device?',
          confirmLabel: 'Log in here',
          tone: 'default',
        });
        if (!proceed) {
          // User chose to stay logged out here; other devices & slots stay active.
          await signOut(authInstance).catch(() => {});
          throw new SessionError('Sign-in cancelled — the other device is still active.');
        }
        return establishSession(user, authInstance, loginSlot, true, emailCreds);
      }
    }

    if (!res.ok) {
      const data = await res.json().catch(() => null);
      await signOut(authInstance).catch(() => {});
      throw new SessionError(apiErrorMessage(data, 'We could not start your session. Please try again.'));
    }

    // Route by the server-verified role + assigned slot, keeping every other
    // already-signed-in account on this browser untouched.
    const data = await res.json().catch(() => ({}));
    const role: string = data.role || 'owner';
    const targetPanel = panelForRole(role);
    const assignedSlot: PanelSlot =
      typeof data.slot === 'number' ? (data.slot as PanelSlot) : (loginSlot ?? 0);

    const targetAuth = getPanelAuth(targetPanel, assignedSlot);
    if (targetAuth !== authInstance) {
      if (targetAuth.currentUser?.uid !== user.uid && emailCreds) {
        await signInWithEmailAndPassword(
          targetAuth,
          emailCreds.email,
          emailCreds.password
        ).catch(() => {});
      }
      await signOut(authInstance).catch(() => {});
    }

    setTabSlot(targetPanel, assignedSlot);
    toast.success('Signed in successfully');

    // Show the full-screen loader NOW — the destination is a server-rendered
    // page that must verify the session before it can paint, so without this the
    // user would keep seeing the stale login form during that round-trip.
    setRedirecting(true);

    let dest = '/dashboard';
    if (role === 'admin') {
      dest = '/admin';
    } else if (role === 'resident' || role === 'tenant') {
      dest = '/resident/home';
    } else {
      // Owner / staff: honour the requested page, but never let an admin-only
      // destination leak through `from`.
      dest = from.startsWith('/admin') ? '/dashboard' : from;
    }
    router.replace(withSlotParam(dest, assignedSlot));
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setGoogleLoading(true);
    try {
      const candidateSlot = pickNextFreeSlot('owner');
      const authInstance =
        candidateSlot !== null
          ? getPanelAuth('owner', candidateSlot)
          : getStagingLoginAuth();
      const provider = new GoogleAuthProvider();
      const userCredential = await signInWithPopup(authInstance, provider);
      await establishSession(userCredential.user, authInstance, candidateSlot);
    } catch (err: unknown) {
      console.error('Google sign-in error:', err);
      const code = authErrorCode(err);

      // Report full technical diagnostics to system logs for admin portal
      reportClientError({
        message: errorMessage(err, 'Google sign-in failed'),
        code: code || 'GOOGLE_SIGNIN_ERROR',
        route: '/login',
        error: err,
        details: { provider: 'google', action: 'signInWithPopup' },
      });

      // Clear, polite, non-technical message for residents and owners
      if (code === 'auth/operation-not-allowed') {
        setError('Google sign-in is temporarily unavailable. Please sign in with your email or contact support.');
      } else if (code === 'auth/popup-closed-by-user') {
        setError('Sign-in was cancelled.');
      } else if (code === 'auth/network-request-failed') {
        setError('Network error. Please check your internet connection.');
      } else if (err instanceof SessionError) {
        setError(err.message);
      } else {
        setError('Unable to sign in with Google. Please try again or use your email.');
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    if (resetSending) return;
    setError('');
    setResetNotice('');
    setResetSending(true);
    try {
      const result = await requestPasswordReset('owner', email);
      if (result.ok) setResetNotice(PASSWORD_RESET_SENT);
      else setError(result.error);
    } finally {
      setResetSending(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setResetNotice('');

    const ev = validateEmail(email);
    if (!ev.valid) {
      setError(ev.error || 'Please enter a valid email address');
      return;
    }
    const pw = validatePassword(password, authMode);
    if (!pw.valid) {
      setError(pw.error || 'Please enter a valid password');
      return;
    }

    setLoading(true);
    try {
      const candidateSlot = pickNextFreeSlot('owner');
      const authInstance =
        candidateSlot !== null
          ? getPanelAuth('owner', candidateSlot)
          : getStagingLoginAuth();
      let userCredential;
      if (authMode === 'signin') {
        userCredential = await signInWithEmailAndPassword(authInstance, ev.cleaned, password);
      } else {
        userCredential = await createUserWithEmailAndPassword(authInstance, ev.cleaned, password);
      }
      await establishSession(
        userCredential.user,
        authInstance,
        candidateSlot,
        false,
        // Also on sign-up: if the server assigns another account slot, the new
        // account must be signed in there too (or live screens see no user).
        { email: ev.cleaned, password }
      );
    } catch (err: unknown) {
      console.error('Email auth error:', err);
      const code = authErrorCode(err);

      // Report technical diagnostics to system logs — not expected outcomes
      // (wrong password, a turned-off account, or a session the server refused
      // on purpose: suspended account, staff access off, rate limit).
      const expected =
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-credential' ||
        code === 'auth/user-disabled' ||
        err instanceof SessionError;
      if (!expected) {
        reportClientError({
          message: errorMessage(err, 'Email authentication failed'),
          code: code || 'EMAIL_AUTH_ERROR',
          route: '/login',
          error: err,
          details: { mode: authMode },
        });
      }

      let msg = 'Unable to sign in. Please try again.';
      if (code === 'auth/operation-not-allowed') {
        msg = 'Email sign-in is temporarily unavailable. Please contact support.';
      } else if (code === 'auth/user-not-found' || code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        msg = 'Invalid email or password. Please try again.';
      } else if (code === 'auth/user-disabled') {
        msg = 'This account was deleted or turned off. To restore it (within 30 days of deleting), contact PGPass support.';
      } else if (code === 'auth/email-already-in-use') {
        msg = 'An account with this email already exists. Please sign in instead.';
      } else if (code === 'auth/weak-password') {
        msg = 'Please choose a stronger password (8+ chars with uppercase, lowercase, number, and symbol).';
      } else if (code === 'auth/network-request-failed') {
        msg = 'Network connection error. Please check your internet connection.';
      } else if (err instanceof SessionError) {
        msg = err.message; // e.g. "Too many requests. Please try again later."
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  if (redirecting) {
    return <AuthLoader />;
  }

  return (
    <AuthShell
      eyebrow="Owner & Staff Login"
      title="Smart PG Management,"
      highlight="Made Easy!"
      description="Manage rooms, beds, residents, rent and maintenance — with rent paid straight to your bank over UPI."
      bullets={['Zero-fee direct UPI rent settlement', 'PIN-protected resident pass links', 'Anti-fraud UTR deduplication']}
      illustration="hero-admin-wide"
      footnote="Secure httpOnly session cookies"
    >
      <div className="space-y-3">
        {isExpired && (
          <InfoBanner tone="warning" title="Session expired" description="Your session has expired. Please sign in to continue." />
        )}
        {wasKicked && (
          <InfoBanner
            tone="warning"
            title="Signed out on this device"
            description="You were signed out because this account was logged in on another device."
          />
        )}
        {wasIdle && (
          <InfoBanner
            tone="info"
            icon="clock"
            title="Signed out for your security"
            description="You were signed out automatically after a period of inactivity, for your security."
          />
        )}

        <div>
          <h2 className="text-[22px] sm:text-[23px] font-extrabold tracking-[-0.025em] text-ink">
            {authMode === 'signin' ? (
              <>
                Welcome <span className="text-gradient">back</span>
              </>
            ) : (
              <>
                Create an <span className="text-gradient">owner account</span>
              </>
            )}
          </h2>
          <p className="mt-0.5 hidden sm:block text-[12.5px] font-medium text-muted">
            Sign in with Google or your email to access your PG dashboard.
          </p>
        </div>

        {/* Primary: 1-Tap Google Sign-In */}
        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={googleLoading || loading}
          className="btn-soft w-full !h-11 gap-2.5 text-sm disabled:opacity-60"
        >
          <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
            />
          </svg>
          <span>{googleLoading ? 'Connecting...' : 'Continue with Google'}</span>
        </button>

        <div className="flex items-center gap-3" aria-hidden="true">
          <span className="h-px flex-1 bg-line" />
          <span className="text-xs font-semibold text-faint">or with email</span>
          <span className="h-px flex-1 bg-line" />
        </div>

        {resetNotice && (
          <div role="status" className="rounded-2xl bg-brand-50 px-3.5 py-3 text-[13px] font-semibold text-brand-700">
            {resetNotice}
          </div>
        )}

        {error && (
          <div role="alert" className="flex items-center gap-2 rounded-2xl bg-danger-bg px-3.5 py-3 text-[13px] font-semibold text-danger-ink animate-shake">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Fallback: Email & Password */}
        <form onSubmit={handleEmailAuth} noValidate className="space-y-2.5 sm:space-y-3">
          <Input
            type="email"
            label="Email address"
            placeholder="owner@example.com"
            leading={<Mail />}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={loading || googleLoading}
            autoComplete="email"
            className="!h-11"
            required
          />

          <div className="space-y-1">
            <Input
              type="password"
              label="Password"
              placeholder={authMode === 'signup' ? 'Create a strong password' : '••••••••'}
              leading={<Lock />}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={loading || googleLoading}
              autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
              className="!h-11"
              required
            />
            {authMode === 'signup' && <PasswordStrength password={password} />}
            {authMode === 'signin' && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  disabled={resetSending || loading || googleLoading}
                  className="min-h-11 px-1 text-[13px] font-bold text-brand-700 hover:underline cursor-pointer disabled:opacity-60"
                >
                  {resetSending ? 'Sending reset link…' : 'Forgot password?'}
                </button>
              </div>
            )}
          </div>

          <Button type="submit" size="full" loading={loading} variant="solid" className="!h-11 text-[14.5px]">
            {authMode === 'signin' ? 'Sign In' : 'Create Account'}
            {!loading && <ArrowRight className="h-4 w-4" />}
          </Button>
        </form>

        {/* One compact row on phones: account switch (left) + resident sign-in (right). */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-[13px] font-medium text-muted">
          {authMode === 'signin' ? (
            <span>
              New here?{' '}
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signup');
                  setError('');
                }}
                className="font-bold text-brand-700 hover:underline cursor-pointer"
              >
                Sign up
              </button>
            </span>
          ) : (
            <span>
              Have an account?{' '}
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signin');
                  setError('');
                }}
                className="font-bold text-brand-700 hover:underline cursor-pointer"
              >
                Sign in
              </button>
            </span>
          )}
          <Link
            href="/resident/login"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-info-bg/80 px-3.5 font-bold text-info-ink press"
          >
            <span className="hidden min-[380px]:inline-flex">
              <Icon3D name="home-blue" size={20} />
            </span>
            Resident login
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
      {confirmDialogEl}
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={<AuthLoader title="Loading…" subtitle="" />}
    >
      <LoginFormContent />
    </Suspense>
  );
}
