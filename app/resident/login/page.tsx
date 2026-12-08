'use client';

import React, { useState, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  signInWithPopup,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  type Auth,
} from 'firebase/auth';
import { getPanelAuth, getStagingLoginAuth } from '@/lib/firebase';
import { PanelSlot, panelForRole } from '@/lib/constants/limits';
import {
  installPanelFetchInterceptor,
  pickNextFreeSlot,
  setTabSlot,
  withSlotParam,
} from '@/lib/client/tabSession';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { validateEmail, validatePassword, validatePhone } from '@/lib/security';
import { errorMessage, readApiError } from '@/lib/utils';
import { AlertCircle, ArrowRight, Lock, Mail, User } from 'lucide-react';
import { AuthShell } from '@/components/brand/AuthShell';
import { Icon3D } from '@/components/brand/Icon3D';
import { PasswordStrength } from '@/components/auth/PasswordStrength';
import toast from 'react-hot-toast';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { requestPasswordReset, PASSWORD_RESET_SENT } from '@/lib/client/passwordReset';

function authErrorCode(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e) {
    const c = (e as { code?: unknown }).code;
    if (typeof c === 'string') return c;
  }
  return '';
}

function ResidentLoginInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // Reason banners when the app redirected the resident here after a session
  // ended — mirrors the owner login so the message is clear, never a dead state.
  const wasKicked = searchParams.get('kicked') === '1';
  const isExpired = searchParams.get('expired') === 'true';
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState('');
  const [resetSending, setResetSending] = useState(false);
  const [pendingGoogle, setPendingGoogle] = useState<{
    email: string;
    slot: PanelSlot | null;
    usingStaging: boolean;
  } | null>(null);
  const [askConfirm, confirmDialogEl] = useConfirm();

  React.useEffect(() => {
    installPanelFetchInterceptor();
  }, []);

  // After Firebase auth: (optionally) register as resident, then mint session.
  const finish = async (
    idToken: string,
    isNew: boolean,
    authInstance: Auth,
    loginSlot: PanelSlot | null,
    overrideEmail?: string,
    emailCreds?: { email: string; password: string }
  ) => {
    const uid = authInstance.currentUser?.uid;
    if (isNew) {
      if (name.trim().length < 2) throw new Error('Please enter your full name (at least 2 characters)');
      const pv = validatePhone(phone);
      if (!pv.valid) throw new Error(pv.error || 'Enter a valid 10-digit mobile number');
      const reg = await fetch('/api/resident/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idToken,
          name: name.trim(),
          phone: pv.cleaned,
          email: (overrideEmail ?? email).trim(),
        }),
      });
      if (!reg.ok) {
        throw new Error(await readApiError(reg, 'Registration failed'));
      }
      // Re-fetch token to pick up the new resident claim.
      idToken = await authInstance.currentUser!.getIdToken(true);
    }
    const { role, slot: assignedSlot } = await mintSession(idToken, authInstance, loginSlot, false);
    const targetPanel = panelForRole(role);
    const targetAuth = getPanelAuth(targetPanel, assignedSlot);
    if (targetAuth !== authInstance) {
      if (uid && targetAuth.currentUser?.uid !== uid && emailCreds) {
        await signInWithEmailAndPassword(
          targetAuth,
          emailCreds.email,
          emailCreds.password
        ).catch(() => {});
      }
      await signOut(authInstance).catch(() => {});
    }
    setTabSlot(targetPanel, assignedSlot);
    const baseDest =
      targetPanel === 'admin'
        ? '/admin'
        : targetPanel === 'owner'
          ? '/dashboard'
          : '/resident/home';
    router.push(withSlotParam(baseDest, assignedSlot));
  };

  // Single-active-session: mint the server session for this (verified) resident.
  // If the account is already active on another device, confirm takeover first
  // — shown only post-authentication, never before.
  const mintSession = async (
    idToken: string,
    authInstance: Auth,
    loginSlot: PanelSlot | null,
    takeover: boolean
  ): Promise<{ role: string; slot: PanelSlot }> => {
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
          await signOut(authInstance).catch(() => {});
          throw new Error('Sign-in cancelled — the other device is still active.');
        }
        return mintSession(idToken, authInstance, loginSlot, true);
      }
    }
    if (!res.ok) {
      await signOut(authInstance).catch(() => {});
      throw new Error(await readApiError(res, 'Could not start your session. Please try again.'));
    }
    const data = await res.json().catch(() => ({}));
    return {
      role: (data.role as string) || 'resident',
      slot: typeof data.slot === 'number' ? (data.slot as PanelSlot) : (loginSlot ?? 0),
    };
  };

  const handleGoogle = async () => {
    setError('');
    setBusy(true);
    try {
      const candidateSlot = pickNextFreeSlot('resident');
      const usingStaging = candidateSlot === null;
      const authInstance =
        candidateSlot !== null
          ? getPanelAuth('resident', candidateSlot)
          : getStagingLoginAuth();
      const cred = await signInWithPopup(authInstance, new GoogleAuthProvider());
      const idToken = await cred.user.getIdToken();
      if (mode === 'signup') {
        const googleName = name.trim() || cred.user.displayName?.trim() || '';
        if (!name.trim() && googleName) setName(googleName);
        const pv = validatePhone(phone);
        if (!pv.valid || googleName.length < 2) {
          // Prompt cleanly for just the missing phone/name instead of failing before Google auth.
          setPendingGoogle({
            email: cred.user.email || '',
            slot: candidateSlot,
            usingStaging,
          });
          return;
        }
        await finish(idToken, true, authInstance, candidateSlot, cred.user.email || '');
      } else {
        await finish(idToken, false, authInstance, candidateSlot);
      }
    } catch (e: unknown) {
      const code = authErrorCode(e);
      let msg = errorMessage(e, 'Google sign-in failed');
      if (code === 'auth/popup-closed-by-user') msg = 'Sign-in was cancelled.';
      else if (code === 'auth/operation-not-allowed') msg = 'Google sign-in is currently unavailable. Please use email instead.';
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteGoogleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (name.trim().length < 2) {
      setError('Please enter your full name (at least 2 characters)');
      return;
    }
    const pv = validatePhone(phone);
    if (!pv.valid) {
      setError(pv.error || 'Enter a valid 10-digit Indian mobile number');
      return;
    }
    const pendingSlot = pendingGoogle?.slot ?? null;
    const authInstance =
      pendingGoogle?.usingStaging || pendingSlot === null
        ? getStagingLoginAuth()
        : getPanelAuth('resident', pendingSlot);
    const user = authInstance.currentUser;
    if (!user) {
      setPendingGoogle(null);
      setError('Your Google session expired. Please try again.');
      return;
    }
    setBusy(true);
    try {
      const idToken = await user.getIdToken();
      await finish(idToken, true, authInstance, pendingSlot, pendingGoogle?.email || user.email || '');
    } catch (err: unknown) {
      const msg = errorMessage(err, 'Could not complete sign-up');
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    if (resetSending) return;
    setError('');
    setResetNotice('');
    setResetSending(true);
    try {
      const result = await requestPasswordReset('resident', email);
      if (result.ok) setResetNotice(PASSWORD_RESET_SENT);
      else setError(result.error);
    } finally {
      setResetSending(false);
    }
  };

  const handleEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    setResetNotice('');

    if (mode === 'signup') {
      if (name.trim().length < 2) {
        setError('Please enter your full name (at least 2 characters)');
        return;
      }
      const pv = validatePhone(phone);
      if (!pv.valid) {
        setError(pv.error || 'Please enter a valid 10-digit Indian mobile number');
        return;
      }
    }

    const ev = validateEmail(email);
    if (!ev.valid) {
      setError(ev.error || 'Please enter a valid email address');
      return;
    }

    const pw = validatePassword(password, mode);
    if (!pw.valid) {
      setError(pw.error || 'Please enter a valid password');
      return;
    }

    setBusy(true);
    try {
      const candidateSlot = pickNextFreeSlot('resident');
      const authInstance =
        candidateSlot !== null
          ? getPanelAuth('resident', candidateSlot)
          : getStagingLoginAuth();
      const cred =
        mode === 'signup'
          ? await createUserWithEmailAndPassword(authInstance, ev.cleaned, password)
          : await signInWithEmailAndPassword(authInstance, ev.cleaned, password);
      const idToken = await cred.user.getIdToken();
      await finish(
        idToken,
        mode === 'signup',
        authInstance,
        candidateSlot,
        ev.cleaned,
        mode === 'signin' ? { email: ev.cleaned, password } : undefined
      );
    } catch (e: unknown) {
      const code = authErrorCode(e);
      let msg = errorMessage(e, 'Sign-in failed').replace('Firebase:', '').trim() || 'Sign-in failed';
      if (code === 'auth/user-not-found' || code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        msg = 'Invalid email or password. Please try again.';
      } else if (code === 'auth/user-disabled') {
        msg = 'This account was deleted or turned off. To restore it (within 30 days of deleting), contact PGPass support.';
      } else if (code === 'auth/email-already-in-use') {
        msg = 'An account with this email already exists. Please sign in instead.';
      } else if (code === 'auth/weak-password') {
        msg = 'Please choose a stronger password (8+ chars with uppercase, lowercase, number, and symbol).';
      } else if (code === 'auth/network-request-failed') {
        msg = 'Network error. Please check your internet connection.';
      }
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      eyebrow="Resident Login"
      title="Your PG,"
      highlight="in your pocket."
      description="See your room, pay rent over UPI, raise maintenance requests and catch every notice — all in one place."
      bullets={['Pay rent directly to your PG over UPI', 'Raise and track maintenance requests', 'Notices and reminders, instantly']}
      illustration="hero-resident"
      footnote="Your data stays private to you and your PG"
    >
      <div className="theme-resident space-y-2.5 sm:space-y-3">
        {(wasKicked || isExpired) && !pendingGoogle && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-2xl bg-amber-50 px-3 py-2.5 text-[12.5px] font-semibold text-amber-900 ring-1 ring-amber-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {wasKicked
                ? 'You were signed out because this account was opened on another device. Please sign in again to continue.'
                : 'Your session has ended. Please sign in again to continue.'}
            </span>
          </div>
        )}
        {pendingGoogle ? (
          <>
            <div>
              <h2 className="text-[22px] font-extrabold tracking-[-0.025em] text-ink">
                Finish your <span className="text-gradient">profile</span>
              </h2>
              <p className="mt-0.5 text-[12.5px] font-medium text-muted">
                Enter your 10-digit mobile number so we can link your PG stay.
              </p>
            </div>

            {error && (
              <div role="alert" className="flex items-center gap-2 rounded-2xl bg-danger-bg px-3 py-2.5 text-[12.5px] font-semibold text-danger-ink animate-shake">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleCompleteGoogleSignup} noValidate className="space-y-3">
              <Input label="Your name" leading={<User />} value={name} onChange={(e) => setName(e.target.value)} disabled={busy} className="!h-11" required />
              <PhoneInput label="Mobile number" value={phone} onChange={setPhone} disabled={busy} compact />
              <Button type="submit" variant="solid" size="full" loading={busy} className="!h-11 text-[14.5px]">
                Complete Sign Up
                {!busy && <ArrowRight className="h-4 w-4" />}
              </Button>
            </form>

            <button
              type="button"
              onClick={() => {
                const pendingAuth = pendingGoogle?.usingStaging
                  ? getStagingLoginAuth()
                  : getPanelAuth('resident', pendingGoogle?.slot ?? 0);
                setPendingGoogle(null);
                setError('');
                void signOut(pendingAuth).catch(() => {});
              }}
              className="w-full text-center text-[12.5px] font-bold text-brand-700 hover:underline"
            >
              Use another account
            </button>
          </>
        ) : (
          <>
            <div>
              <h2 className="text-[22px] sm:text-[23px] font-extrabold tracking-[-0.025em] text-ink">
                {mode === 'signup' ? (
                  <>
                    Create your <span className="text-gradient">resident account</span>
                  </>
                ) : (
                  <>
                    Welcome <span className="text-gradient">back</span>
                  </>
                )}
              </h2>
              {mode === 'signin' && (
                <p className="mt-0.5 hidden sm:block text-[12.5px] font-medium text-muted">Access your PG, payments and issues.</p>
              )}
            </div>

            {/* Primary: 1-Tap Google Sign-In (matches owner/staff login order) */}
            <button
              type="button"
              onClick={handleGoogle}
              disabled={busy}
              className={`btn-soft w-full gap-2.5 text-sm disabled:opacity-60 ${mode === 'signup' ? '!h-10' : '!h-11'}`}
            >
              <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
              </svg>
              Continue with Google
            </button>

            <div className="flex items-center gap-3" aria-hidden="true">
              <span className="h-px flex-1 bg-line" />
              <span className="text-xs font-semibold text-faint">or with email</span>
              <span className="h-px flex-1 bg-line" />
            </div>

            {resetNotice && (
              <div role="status" className="rounded-2xl bg-brand-50 px-3 py-2 text-[12.5px] font-semibold text-brand-700">
                {resetNotice}
              </div>
            )}

            {error && (
              <div role="alert" className="flex items-center gap-2 rounded-2xl bg-danger-bg px-3 py-2 text-[12px] font-semibold text-danger-ink animate-shake">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleEmail} noValidate className={mode === 'signup' ? 'space-y-2' : 'space-y-2.5'}>
              {mode === 'signup' ? (
                <>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <Input
                      label="Your name"
                      placeholder="Full name"
                      leading={<User />}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      disabled={busy}
                      className="!h-10"
                      autoComplete="name"
                      required
                    />
                    <PhoneInput
                      label="Mobile number"
                      value={phone}
                      onChange={setPhone}
                      disabled={busy}
                      compact
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <Input
                      label="Email address"
                      type="email"
                      leading={<Mail />}
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoComplete="email"
                      required
                      disabled={busy}
                      className="!h-10"
                    />
                    <Input
                      label="Password"
                      type="password"
                      leading={<Lock />}
                      placeholder="Strong password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="new-password"
                      required
                      disabled={busy}
                      className="!h-10"
                    />
                  </div>
                  <PasswordStrength password={password} />
                </>
              ) : (
                <>
                  <Input
                    label="Email address"
                    type="email"
                    leading={<Mail />}
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                    required
                    disabled={busy}
                    className="!h-11"
                  />
                  <Input
                    label="Password"
                    type="password"
                    leading={<Lock />}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                    disabled={busy}
                    className="!h-11"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      disabled={resetSending || busy}
                      className="min-h-11 px-1 text-[13px] font-bold text-brand-700 hover:underline cursor-pointer disabled:opacity-60"
                    >
                      {resetSending ? 'Sending reset link…' : 'Forgot password?'}
                    </button>
                  </div>
                </>
              )}

              <Button type="submit" variant="solid" size="full" loading={busy} className="!h-11 text-[14.5px]">
                {mode === 'signup' ? 'Create Account' : 'Sign In'}
                {!busy && <ArrowRight className="h-4 w-4" />}
              </Button>
            </form>

            {/* One compact row matching owner/staff login: account switch (left) + owner/staff pill (right). */}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-[13px] font-medium text-muted">
              {mode === 'signin' ? (
                <span>
                  New here?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signup');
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
                      setMode('signin');
                      setError('');
                    }}
                    className="font-bold text-brand-700 hover:underline cursor-pointer"
                  >
                    Sign in
                  </button>
                </span>
              )}
              <Link
                href="/login"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-brand-50 px-3.5 font-bold text-brand-700 press"
              >
                <span className="hidden min-[380px]:inline-flex">
                  <Icon3D name="building" size={20} />
                </span>
                Owner / Staff login
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </>
        )}
      </div>
      {confirmDialogEl}
    </AuthShell>
  );
}

export default function ResidentLoginPage() {
  // useSearchParams (for the session-reason banner) requires a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <ResidentLoginInner />
    </Suspense>
  );
}
