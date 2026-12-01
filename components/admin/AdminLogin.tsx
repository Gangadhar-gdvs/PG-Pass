'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { isPathBasedAdmin } from './adminHref';
import { ArrowRight, Lock, Mail, ShieldCheck } from 'lucide-react';
import { Logo } from '@/components/brand/Logo';
import { Icon3D } from '@/components/brand/Icon3D';
import { Illustration } from '@/components/brand/Illustration';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { InfoBanner } from '@/components/ui/dashboard-kit';

/**
 * The admin console sign-in screen (shown before a verified admin session). All
 * auth state + handlers are owned by the page and passed in, so this is a pure
 * presentational component.
 *
 * Uses the same two-column desktop / compact-mobile proportions as AuthShell so
 * the entire form fits on both 360px phones and 720p/768p+ laptop/desktop
 * screens with zero clipping, while omitting any "Back to Home" link (the
 * admin console runs on its own host).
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
  const onMainHost = isPathBasedAdmin(usePathname());
  return (
    <div className="theme-admin min-h-[100dvh] w-full overflow-x-clip text-ink">
      <div
        className="mx-auto flex min-h-[100dvh] w-full max-w-6xl flex-col px-4 sm:px-6 lg:px-10"
        style={{
          paddingTop: 'max(0.75rem, env(safe-area-inset-top))',
          paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
        }}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between py-0.5 md:py-1">
          <span className="inline-flex items-center rounded-full border border-white bg-white/75 px-3 py-1.5 shadow-[0_10px_24px_-14px_rgba(70,40,160,0.45)]">
            <Logo size={28} />
          </span>
          <span className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-white bg-white/80 px-3 text-[12px] font-bold text-ink-2 shadow-[0_8px_18px_-10px_rgba(70,40,160,0.4)] sm:px-3.5 sm:text-[13px]">
            <Lock className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
            <span className="hidden min-[380px]:inline">Authorized personnel</span>
            <span className="min-[380px]:hidden">Admin only</span>
          </span>
        </div>

        {/* Main responsive split layout */}
        <div className="grid flex-1 grid-cols-1 content-center items-center gap-4 py-2 md:grid-cols-[1.08fr_1fr] md:gap-8 lg:gap-14">
          {/* Left column: brand & platform overview */}
          <div className="relative text-center md:text-left">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[image:var(--grad-brand)] px-3 py-1 text-[12px] font-bold text-white shadow-[var(--shadow-brand)] md:px-3.5 md:text-[13px]">
              <ShieldCheck className="h-3.5 w-3.5 md:h-4 md:w-4" aria-hidden="true" />
              Admin Panel
            </span>

            <h1 className="mt-2 text-[24px] font-extrabold leading-[1.08] tracking-[-0.03em] text-ink sm:text-[30px] md:mt-2.5 md:text-[34px] lg:text-[40px] xl:text-[44px]">
              PGPass <span className="swoosh text-gradient">Super Admin</span>
            </h1>

            <p className="mt-2.5 hidden max-w-md text-[14px] font-medium leading-relaxed text-ink-2 md:block lg:text-[15px]">
              Monitor every PG, approve plan upgrades, inspect system diagnostics, and support owners from one secure console.
            </p>

            <ul className="mt-3 hidden space-y-1.5 md:block">
              {[
                'Platform-wide PG directory & live telemetry',
                'Subscription approvals & per-PG feature gates',
                'Real-time error logs & support oversight',
              ].map((item) => (
                <li key={item} className="flex items-center gap-2.5 text-[13px] font-semibold text-ink-2 lg:text-sm">
                  <Icon3D name="check" size={20} />
                  <span>{item}</span>
                </li>
              ))}
            </ul>

            <div className="relative mt-3 hidden md:flex md:justify-start">
              <Illustration
                name="hero-admin"
                width={320}
                priority
                float
                className="!w-[280px] lg:!w-[320px] xl:!w-[360px] [@media(max-height:580px)]:!w-[250px]"
              />
            </div>
          </div>

          {/* Right column: sign-in card */}
          <div className="relative mx-auto w-full max-w-[440px] md:mx-0 md:justify-self-end">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -inset-6 rounded-[40px] bg-[radial-gradient(60%_60%_at_70%_20%,rgba(190,160,255,0.45),transparent_70%)] blur-2xl"
            />
            <div className="app-card relative rounded-[26px] p-5 shadow-[var(--shadow-float)] sm:p-6">
              <div>
                <h2 className="text-[21px] font-extrabold tracking-[-0.025em] text-ink sm:text-[24px]">
                  Console <span className="text-gradient">Sign In</span>
                </h2>
                <p className="mt-1 hidden text-[13px] font-medium text-muted sm:block">
                  Sign in with your authorized admin email and password.
                </p>
              </div>

              {signedInButNotAdmin && (
                <InfoBanner
                  tone="danger"
                  title="Not an admin account"
                  description="You are signed in, but this account is not an authorized administrator. The admin console is restricted to provisioned admin accounts."
                  className="mt-4 text-left"
                >
                  <div className={`grid ${onMainHost ? 'grid-cols-2' : 'grid-cols-1'} divide-x divide-white/70`}>
                    {/* On the separate admin host /dashboard would be rewritten
                        into the admin console (404) — only offer it path-based. */}
                    {onMainHost && (
                      <Link
                        href="/dashboard"
                        className="flex min-h-11 items-center justify-center px-3 text-center text-[13px] font-bold text-brand-700 transition-colors hover:bg-white/50"
                      >
                        Go to Owner Dashboard
                      </Link>
                    )}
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

              <form onSubmit={onSubmit} noValidate className="mt-4 space-y-3.5 sm:mt-5 sm:space-y-4">
                <Input
                  label="Admin Email Address"
                  type="email"
                  placeholder="admin@yourdomain.com"
                  value={email}
                  onChange={(e) => onEmailChange(e.target.value)}
                  autoComplete="email"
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
                  autoComplete="current-password"
                  required
                  disabled={submitting}
                  leading={<Lock />}
                />

                {authError && (
                  <InfoBanner tone="danger" title="Sign-in failed" description={authError} className="animate-shake" />
                )}

                <Button type="submit" size="full" variant="solid" loading={submitting} className="!h-12 text-[15px]">
                  Sign In to Admin Console
                  {!submitting && <ArrowRight className="h-4 w-4" />}
                </Button>
              </form>

              {/* Admin is a separate console (its own host) — there is no app
                  "home" to return to here, so we just show the access notice. */}
              <div className="mt-4 flex items-center justify-center gap-2 border-t border-line pt-3 text-xs font-semibold text-muted sm:mt-5">
                <span>Restricted to provisioned administrator accounts</span>
              </div>
            </div>

            <div className="mt-3 hidden items-center justify-center gap-1.5 text-xs font-semibold text-muted sm:flex">
              <ShieldCheck className="h-4 w-4 text-success" aria-hidden="true" />
              <span>Claim-verified httpOnly admin session</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
