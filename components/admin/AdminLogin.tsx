'use client';

import React from 'react';
import Link from 'next/link';
import { Lock, Mail, ShieldCheck } from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import { Illustration } from '@/components/brand/Illustration';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { InfoBanner } from '@/components/ui/dashboard-kit';

/**
 * The admin console sign-in screen (shown before a verified admin session). All
 * auth state + handlers are owned by the page and passed in, so this is a pure
 * presentational component.
 */
export function AdminLogin({
  email,
  password,
  authError,
  submitting,
  signedInButNotAdmin,
  onEmailChange,
  onPasswordChange,
  onSubmit,
  onLogout,
}: {
  email: string;
  password: string;
  authError: string;
  submitting: boolean;
  signedInButNotAdmin: boolean;
  onEmailChange: (v: string) => void;
  onPasswordChange: (v: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onLogout: () => void;
}) {
  return (
    <div
      className="theme-admin flex min-h-[100dvh] flex-col items-center justify-center px-4 text-ink sm:pb-10"
      style={{
        paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
        paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
      }}
    >
      <div className="w-full max-w-md animate-pop">
        <div className="mb-3 flex justify-center sm:mb-5">
          <Logo size={38} />
        </div>

        <div className="app-card relative overflow-hidden p-5 sm:p-8">
          <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-20 h-52 w-52 rounded-full bg-brand-200/50 blur-3xl" />
          <div className="relative">
            {/* Phones: a smaller scene so the whole form fits one screen. */}
            <Illustration name="hero-admin" width={280} priority float className="mx-auto block w-[118px] sm:w-[280px]" />

            <div className="mt-2 text-center">
              <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-[image:var(--grad-brand)] px-3.5 py-1.5 text-[13px] font-bold text-white shadow-[var(--shadow-brand)]">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                Admin Panel
              </span>
              <h1 className="mt-1 sm:mt-3 text-[24px] font-extrabold leading-tight tracking-[-0.025em] text-ink sm:text-[26px]">
                PGPass <span className="text-gradient">Super Admin</span>
              </h1>
              <p className="mt-1.5 hidden sm:block text-sm font-medium leading-relaxed text-muted">
                Sign in with your authorized admin email and password.
              </p>
            </div>

            {signedInButNotAdmin && (
              <InfoBanner
                tone="danger"
                title="Not an admin account"
                description="You are signed in, but this account is not an authorized administrator. The admin console is restricted to provisioned admin accounts."
                className="mt-4 sm:mt-5 text-left"
              >
                <div className="grid grid-cols-2 divide-x divide-white/70">
                  <Link
                    href="/dashboard"
                    className="flex min-h-11 items-center justify-center px-3 text-center text-[13px] font-bold text-brand-700 transition-colors hover:bg-white/50"
                  >
                    Go to Owner Dashboard
                  </Link>
                  <button
                    type="button"
                    onClick={onLogout}
                    className="flex min-h-11 items-center justify-center px-3 text-[13px] font-bold text-ink-2 transition-colors hover:bg-white/50"
                  >
                    Sign out
                  </button>
                </div>
              </InfoBanner>
            )}

            <form onSubmit={onSubmit} className="mt-4 space-y-3 sm:mt-6 sm:space-y-4">
              <Input
                label="Admin Email Address"
                type="email"
                placeholder="admin@yourdomain.com"
                value={email}
                onChange={(e) => onEmailChange(e.target.value)}
                required
                autoFocus
                disabled={submitting}
                leading={<Mail />}
              />

              <Input
                label="Admin Password"
                type="password"
                placeholder="••••••••••••"
                value={password}
                onChange={(e) => onPasswordChange(e.target.value)}
                required
                disabled={submitting}
                leading={<Lock />}
              />

              {authError && (
                <InfoBanner tone="danger" title="Sign-in failed" description={authError} className="animate-shake" />
              )}

              <Button type="submit" size="full" variant="solid" loading={submitting}>
                Sign In to Admin Console
              </Button>
            </form>

            {/* Admin is a separate console (its own host) — there is no app
                "home" to return to here, so we just show the access notice. */}
            <div className="mt-4 sm:mt-6 flex items-center justify-center gap-3 border-t border-line pt-3 text-xs">
              <span className="font-semibold text-muted">Authorized personnel only</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
