'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check } from 'lucide-react';
import { useAsyncData } from '@/hooks/useAsyncData';
import { apiGet } from '@/lib/client/api';
import { formatCurrency } from '@/lib/utils';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { StatGridSkeleton, ListSkeleton, PanelSkeleton } from '@/components/ui/skeletons';
import {
  QuickActionGrid,
  SectionCard,
  ActivityRow,
  ArrowDot,
  InfoBanner,
  type QuickAction,
} from '@/components/ui/dashboard-kit';
import { Illustration } from '@/components/brand/Illustration';
import { Icon3D } from '@/components/brand/Icon3D';
import { AdminAnalyticsCard } from '@/components/admin/AdminAnalyticsCard';
import { useAdmin, AdminNoAccess } from '@/components/admin/AdminContext';
import { adminNavFor } from '@/components/admin/adminNav';
import { adminHref } from '@/components/admin/adminHref';
import { fmtCount, pgTitle, pgStatusOf, type PlatformStats } from '@/components/admin/adminTypes';

/**
 * `/admin` — platform Overview: greeting, platform stat tiles, analytics,
 * quick actions, recent PGs and the platform queue. Data is the first page of
 * `/api/admin/overview` (per-PG COUNTS only — full lists load on a PG's page).
 */
export default function AdminOverviewPage() {
  const { can, me } = useAdmin();
  const router = useRouter();
  const allowed = can(ADMIN_PERMISSIONS.PLATFORM_VIEW);
  // A staff admin without platform access lands on the first page they CAN open.
  const fallbackPath = allowed ? null : (adminNavFor(me).find((i) => i.id !== 'overview')?.path ?? null);

  useEffect(() => {
    if (fallbackPath) router.replace(adminHref(fallbackPath));
  }, [fallbackPath, router]);

  if (!allowed) {
    return fallbackPath ? (
      <ListSkeleton rows={3} />
    ) : (
      <AdminNoAccess what="the admin dashboard" permission={ADMIN_PERMISSIONS.PLATFORM_VIEW} />
    );
  }
  return <OverviewBody />;
}

function OverviewBody() {
  const { can, isSuper, me, navCounts } = useAdmin();
  const { data: stats, loading, error, denied, reload } = useAsyncData(
    () => apiGet<PlatformStats>('/api/admin/overview'),
    []
  );

  if (denied) return <AdminNoAccess what="the admin dashboard" permission={ADMIN_PERMISSIONS.PLATFORM_VIEW} />;

  const allPgs = stats?.allPgs || [];
  const totalBeds = stats?.platformTotalBeds || 0;
  const occupiedBeds = stats?.platformOccupiedBeds || 0;
  const occupancyPct = totalBeds > 0 ? Math.round((occupiedBeds / totalBeds) * 100) : 0;
  const paidBills = allPgs.reduce((acc, p) => acc + (p.paidRecords || 0), 0);
  const pendingBills = allPgs.reduce((acc, p) => acc + (p.pendingRecords || 0), 0);
  const occupiedRent = allPgs.reduce((acc, p) => acc + (p.occupiedPotential || 0), 0);
  const setupPendingCount = allPgs.filter((p) => pgStatusOf(p) === 'setup').length;
  const suspendedCount = allPgs.filter((p) => pgStatusOf(p) === 'suspended').length;
  const upgradeCount = navCounts.upgrades || 0;
  const errorLogCount = navCounts.logs || 0;
  const heroRoleTitle = me.adminRole === 'staff' ? 'Staff Admin!' : 'Super Admin!';
  const pgsHref = adminHref('/pgs');

  const quickActions: QuickAction[] = [
    { label: 'Manage PGs', icon: 'building', tint: 'violet', href: pgsHref },
    { label: 'Residents', icon: 'users', tint: 'sky', href: adminHref('/residents') },
  ];
  if (can(ADMIN_PERMISSIONS.SUBSCRIPTIONS_MANAGE))
    quickActions.push({ label: 'Upgrade Requests', icon: 'rupee', tint: 'mint', href: adminHref('/upgrades') });
  if (can(ADMIN_PERMISSIONS.SUPPORT_MANAGE))
    quickActions.push({ label: 'Owner Support', icon: 'bell-purple', tint: 'peach', href: adminHref('/support') });
  if (can(ADMIN_PERMISSIONS.LOGS_VIEW))
    quickActions.push({ label: 'System Logs', icon: 'report', tint: 'indigo', href: adminHref('/logs') });
  if (isSuper) quickActions.push({ label: 'Manage Admins', icon: 'staff', tint: 'sky', href: adminHref('/admins') });
  // Fill an uneven grid with a refresh tile (6 tiles = two tidy rows of 3).
  if (quickActions.length < 6) quickActions.push({ label: 'Refresh Data', icon: 'chart', tint: 'violet', onClick: reload });
  const qaCount = quickActions.length;
  const qaColumns: 2 | 3 = qaCount >= 5 || qaCount === 3 ? 3 : 2;

  const queueTarget = can(ADMIN_PERMISSIONS.SUBSCRIPTIONS_MANAGE)
    ? '/upgrades'
    : can(ADMIN_PERMISSIONS.LOGS_VIEW)
      ? '/logs'
      : '/pgs';

  return (
    <>
      {/* Greeting hero */}
      <section className="relative grid grid-cols-1 items-center gap-3 sm:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] sm:gap-4 lg:gap-6">
        <div className="relative z-10 min-w-0">
          <h1 className="flex flex-col items-start">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[image:var(--grad-brand)] px-3.5 py-1 text-[12.5px] font-bold text-white shadow-[var(--shadow-brand)]">
              Welcome back,
            </span>
            <span className="mt-2 inline-flex items-start gap-2 text-[30px] font-extrabold leading-[1.04] tracking-[-0.035em] text-ink sm:text-[36px] lg:text-[44px]">
              <span>{heroRoleTitle}</span>
              <svg
                aria-hidden="true"
                viewBox="0 0 28 28"
                className="mt-0.5 hidden h-5 w-5 shrink-0 text-brand-400 sm:block lg:h-6 lg:w-6"
                fill="none"
              >
                <path d="M5 10L11 3M9 15L21 9M11 21L23 20" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
              </svg>
            </span>
          </h1>
          <p className="mt-2 max-w-lg text-[13.5px] font-medium text-ink-2 sm:text-[15px]">
            Manage the entire PGPass ecosystem from one place.
          </p>
          <ul className="mt-2.5 flex flex-wrap items-center gap-2 text-[12px] font-semibold text-ink-2">
            {['All PGs at a glance', 'Complete control', 'Real-time updates'].map((item) => (
              <li
                key={item}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/85 bg-white/60 px-2.5 py-0.5 shadow-[0_6px_14px_-10px_rgba(70,40,160,0.35)]"
              >
                <Check className="h-3.5 w-3.5 text-brand" strokeWidth={2.8} aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative hidden items-center justify-end sm:flex">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-4 rounded-full bg-[radial-gradient(closest-side,rgba(255,255,255,0.75),rgba(238,232,254,0))] blur-xl"
          />
          <Illustration
            name="hero-admin-wide"
            width={480}
            priority
            float
            className="relative !w-[320px] md:!w-[390px] lg:!w-[465px] xl:!w-[495px] -my-6"
          />
        </div>
      </section>

      {/* Platform stat tiles (label top, big number below, 3D icon left, arrow right) */}
      {loading && !stats ? (
        <StatGridSkeleton count={4} />
      ) : (
        <div className="relative z-10 grid grid-cols-1 gap-3 min-[440px]:grid-cols-2 xl:grid-cols-4 stagger">
          {[
            { icon: 'house' as const, tint: 'violet', label: 'Total PGs', value: fmtCount(stats?.platformTotalPgs) },
            { icon: 'users' as const, tint: 'sky', label: 'Active Residents', value: fmtCount(stats?.platformTotalResidents) },
            { icon: 'bed' as const, tint: 'mint', label: 'Total Beds', value: fmtCount(stats?.platformTotalBeds) },
            { icon: 'wallet-orange' as const, tint: 'peach', label: 'Loaded Volume', value: formatCurrency(stats?.platformTotalVolume || 0) },
          ].map((tile) => (
            <Link
              key={tile.label}
              href={pgsHref}
              className={`tint-card tint-${tile.tint} flex h-full w-full items-center gap-3 px-3.5 py-3 text-left press lift`}
            >
              <Icon3D name={tile.icon} size={38} />
              <span className="flex min-w-0 flex-1 flex-col-reverse">
                <span className="truncate text-[20px] font-extrabold leading-tight tracking-[-0.02em] text-ink font-mono-numbers">
                  {tile.value}
                </span>
                <span className="truncate text-[11.5px] font-semibold text-ink-2">{tile.label}</span>
              </span>
              <ArrowDot />
            </Link>
          ))}
        </div>
      )}

      {error && !loading && (
        <InfoBanner
          tone="danger"
          title="Couldn't load platform telemetry"
          description="Platform totals and recent PGs are unavailable right now. Check your connection and try again."
          action={
            <Button size="sm" variant="outline" onClick={reload}>
              Retry
            </Button>
          }
        />
      )}

      {/* Middle row: Platform Analytics + Quick Actions */}
      <div className="grid items-stretch gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        {loading && !stats ? (
          <PanelSkeleton height="h-64" />
        ) : (
          <AdminAnalyticsCard
            occupancyPct={occupancyPct}
            occupiedBeds={occupiedBeds}
            totalBeds={totalBeds}
            paidBills={paidBills}
            pendingBills={pendingBills}
            occupiedRent={occupiedRent}
            allPgs={allPgs}
          />
        )}
        <QuickActionGrid actions={quickActions} columns={qaColumns} href={pgsHref} />
      </div>

      {/* Bottom overview row: Recent PGs + Platform Queue */}
      <div className="grid items-stretch gap-4 lg:grid-cols-2">
        <SectionCard title="Recent PGs" icon="building" className="h-full" href={pgsHref}>
          {loading && !stats ? (
            <ListSkeleton rows={3} />
          ) : allPgs.length === 0 ? (
            <EmptyState
              icon3d="building"
              title={error ? 'PGs unavailable right now' : 'No PGs registered yet'}
              description={
                error ? 'Retry above to load the PG list.' : 'Registered PGs will appear here once owners sign up.'
              }
              className="py-4"
            />
          ) : (
            <div className="divide-y divide-line">
              {allPgs.slice(0, 3).map((pg) => {
                const status = pgStatusOf(pg);
                return (
                  <ActivityRow
                    key={pg.owner.id}
                    icon="building"
                    tint={status === 'suspended' ? 'rose' : 'violet'}
                    title={pgTitle(pg)}
                    subtitle={`${pg.owner.name || 'Owner'} · ${pg.occupiedBeds}/${pg.totalBeds} beds occupied`}
                    trailing={
                      <Badge variant={status === 'suspended' ? 'danger' : status === 'setup' ? 'pending' : 'paid'}>
                        {status === 'suspended' ? 'Suspended' : status === 'setup' ? 'Setup' : 'Active'}
                      </Badge>
                    }
                    href={adminHref(`/pgs/${encodeURIComponent(pg.owner.id)}`)}
                  />
                );
              })}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Platform Queue" icon="calendar" className="h-full" href={adminHref(queueTarget)}>
          <div className="divide-y divide-line">
            {can(ADMIN_PERMISSIONS.SUBSCRIPTIONS_MANAGE) && (
              <ActivityRow
                icon="rupee-badge"
                tint="mint"
                title="Subscription Upgrades"
                subtitle={
                  upgradeCount > 0
                    ? `${upgradeCount} UTR settlement(s) awaiting approval`
                    : 'Open to inspect pending upgrade requests'
                }
                trailing={
                  <Badge variant={upgradeCount > 0 ? 'pending' : 'brand'}>
                    {upgradeCount > 0 ? `${upgradeCount} pending` : 'Review'}
                  </Badge>
                }
                href={adminHref('/upgrades')}
              />
            )}
            {can(ADMIN_PERMISSIONS.LOGS_VIEW) && (
              <ActivityRow
                icon="alert"
                tint={errorLogCount > 0 ? 'rose' : 'sky'}
                title="System Diagnostics"
                subtitle={
                  errorLogCount > 0 ? `${errorLogCount} error event(s) captured` : 'Inspect server & client error logs'
                }
                trailing={
                  <Badge variant={errorLogCount > 0 ? 'danger' : 'paid'}>
                    {errorLogCount > 0 ? `${errorLogCount} errors` : 'Logs'}
                  </Badge>
                }
                href={adminHref('/logs')}
              />
            )}
            <ActivityRow
              icon="building-orange"
              tint="peach"
              title="Onboarding & Accounts"
              subtitle={`${setupPendingCount} setup pending · ${suspendedCount} suspended`}
              trailing={
                <Badge variant={suspendedCount > 0 ? 'danger' : setupPendingCount > 0 ? 'pending' : 'paid'}>
                  {setupPendingCount + suspendedCount > 0 ? `${setupPendingCount + suspendedCount} flagged` : 'All clear'}
                </Badge>
              }
              href={adminHref(suspendedCount > 0 ? '/pgs?status=suspended' : setupPendingCount > 0 ? '/pgs?status=setup' : '/pgs')}
            />
          </div>
        </SectionCard>
      </div>
    </>
  );
}
