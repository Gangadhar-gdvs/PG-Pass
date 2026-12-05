'use client';

import React from 'react';
import { useOwnerAvatarUrl } from '@/lib/client/ownerAvatar';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { isNavStillPending, navClick, useNavPending } from '@/lib/client/navPending';
import { NavPendingContent } from '@/components/ui/nav-pending-content';
import { useAuth } from '@/hooks/useAuth';
import {
  getTabSlot,
  installPanelFetchInterceptor,
  setTabSlot,
  syncSlotQueryParam,
  withSlotParam,
} from '@/lib/client/tabSession';
import type { PanelSlot } from '@/lib/constants/limits';
import { useSessionExpiryRedirect } from '@/hooks/useSessionExpiryRedirect';
import { OwnerSessionProvider, OwnerSession } from '@/hooks/useOwner';
import {
  House,
  Users,
  Settings,
  LogOut,
  CreditCard,
  UserCheck,
  BarChart3,
  Wrench,
  Wallet,
  BedDouble,
  Luggage,
  UserPlus,
  LifeBuoy,
  Megaphone,
  ClipboardList,
  FileText,
  DoorOpen,
  Plus,
  Zap,
  Package,
  UserRound,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { PropertySwitcher } from '@/components/owner/PropertySwitcher';
import { GlobalHeader } from '@/components/layout/GlobalHeader';
import { PageHeaderProvider } from '@/components/layout/PageHeaderContext';
import { useNotifications } from '@/hooks/useNotifications';
import { BottomTabBar, type TabItem } from '@/components/ui/bottom-tab-bar';
import { IdleLogout } from '@/components/auth/IdleLogout';
import { Logo, LogoMark } from '@/components/brand/Logo';
import { canAccessPage } from '@/lib/constants/navAccess';

const navLinks: TabItem[] = [
  { href: '/dashboard', label: 'Home', icon: House, icon3d: 'house', tint: 'violet' },
  { href: '/beds', label: 'Rooms & Beds', icon: BedDouble, icon3d: 'bed', tint: 'sky' },
  { href: '/tenants', label: 'Residents', icon: Users, icon3d: 'users', tint: 'violet' },
  { href: '/requests', label: 'Join Requests', icon: UserPlus, icon3d: 'user-add', tint: 'indigo' },
  { href: '/guests', label: 'Guests', icon: Luggage, icon3d: 'bed-teal', tint: 'mint' },
  { href: '/analytics', label: 'Analytics', icon: BarChart3, icon3d: 'chart', tint: 'violet' },
  { href: '/reports', label: 'Reports', icon: FileText, icon3d: 'report', tint: 'indigo' },
  { href: '/expenses', label: 'Expenses', icon: Wallet, icon3d: 'wallet-orange', tint: 'peach' },
  { href: '/utilities', label: 'Utilities', icon: Zap, icon3d: 'bolt', tint: 'amber' },
  { href: '/maintenance', label: 'Maintenance', icon: Wrench, icon3d: 'wrench', tint: 'sky' },
  { href: '/inventory', label: 'Room Inventory', icon: Package, icon3d: 'tools', tint: 'indigo' },
  { href: '/tasks', label: 'Tasks', icon: ClipboardList, icon3d: 'doc-green', tint: 'mint' },
  { href: '/visitors', label: 'Visitors', icon: DoorOpen, icon3d: 'user-add', tint: 'sky' },
  { href: '/notices', label: 'Notices', icon: Megaphone, icon3d: 'megaphone', tint: 'violet' },
  { href: '/staff', label: 'Wardens & Staff', icon: UserCheck, icon3d: 'staff', tint: 'indigo' },
  { href: '/billing', label: 'Subscription', icon: CreditCard, icon3d: 'rupee', tint: 'mint' },
  { href: '/support', label: 'Support', icon: LifeBuoy, icon3d: 'bell-purple', tint: 'violet' },
  { href: '/settings', label: 'Settings', icon: Settings, icon3d: 'tools-purple', tint: 'slate' },
];

const byHref = (href: string) => navLinks.find((l) => l.href === href)!;

/**
 * Phone bottom bar: Home · Beds · (+) · Residents · More. Analytics ("Stats")
 * moved into More to make room for Rooms & Beds. Short labels fit 320px.
 */
const bottomTabs: TabItem[] = [
  { ...byHref('/dashboard'), label: 'Home' },
  { ...byHref('/beds'), label: 'Beds' },
  { ...byHref('/tenants'), label: 'Residents' },
];
const bottomTabHrefs = bottomTabs.map((t) => t.href);


export function OwnerShell({
  session,
  children,
}: {
  session: OwnerSession;
  children: React.ReactNode;
}) {
  const serverSlot: PanelSlot = session.slot ?? 0;
  const { user, logout } = useAuth({ panel: 'owner', slot: serverSlot });
  // Already allowed notifications on this device? Attach them to THIS account
  // (logout detaches them, so a shared phone never gets someone else's pushes).
  React.useEffect(() => {
    if (!user?.uid) return;
    void import('@/lib/client/push').then((m) => m.resyncPush());
  }, [user?.uid]);
  const router = useRouter();
  const pathname = usePathname();
  // A tapped sidebar/tab item is "on its way" until the route moves (shared state).
  const navPending = useNavPending();
  const pendingPath = isNavStillPending(navPending, pathname) ? navPending.path : null;
  // A 401 from any API call (expired/revoked session) reloads → server layout
  // redirects to the correct login instead of the user being stuck.
  useSessionExpiryRedirect();

  // Keep this tab locked to its assigned account slot across client-side links
  // and full F5 reloads (without letting another tab's slot overwrite it).
  React.useEffect(() => {
    installPanelFetchInterceptor();
    const pinnedSlot = getTabSlot('owner');
    if (pinnedSlot !== null && pinnedSlot !== serverSlot) {
      window.location.replace(
        withSlotParam(window.location.pathname + window.location.search, pinnedSlot)
      );
      return;
    }
    setTabSlot('owner', serverSlot);
    syncSlotQueryParam(serverSlot);
  }, [serverSlot, pathname]);

  const isStaff = session.role === 'staff';
  // Menus only show pages this user can actually open: owners see everything;
  // staff see what their permissions allow (same gates as the API + rules).
  const visibleFor = <T extends { href: string }>(items: T[]) =>
    items.filter((i) => canAccessPage(i.href, session.role, session.permissions));

  const signOut = async () => {
    await logout();
    // Full document navigation (not router.push) so the browser does NOT serve
    // the authenticated owner shell from bfcache when the user navigates back or
    // reopens the tab. `replace` also drops the owner page from history.
    if (typeof window !== 'undefined') {
      window.location.replace('/login');
    } else {
      router.replace('/login');
    }
  };

  const displayPhone = session.phoneNumber || '+91 Owner';
  // Prefer the person's name for avatar initials; fall back to the phone.
  const avatarName = user?.displayName || displayPhone;

  // Owner profile picture (private storage → short-lived URL). Staff keep initials.
  const avatarUrl = useOwnerAvatarUrl(!isStaff);

  // Drives the global header's bell dot (per-user unread count).
  const { unreadCount } = useNotifications();

  // Desktop sidebar collapse (icons-only rail ↔ full labels), persisted. SSR-safe:
  // starts expanded on the server, reads the saved preference after mount so there
  // is no hydration mismatch.
  const [collapsed, setCollapsed] = React.useState(false);
  React.useEffect(() => {
    // Deferred to a microtask: no synchronous setState in the effect body (AGENTS §10).
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        setCollapsed(localStorage.getItem('pgpass_sidebar_collapsed') === '1');
      } catch {
        /* ignore */
      }
    });
    return () => {
      active = false;
    };
  }, []);
  const toggleCollapsed = React.useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('pgpass_sidebar_collapsed', next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  return (
    <OwnerSessionProvider value={session}>
      <IdleLogout
        role={session.role}
        slot={serverSlot}
        ownerId={session.ownerId}
        redirectTo="/login"
      />
      <div className="theme-owner min-h-screen text-ink flex flex-col md:flex-row">
        {/* Desktop sidebar — flush full-height frosted panel matching AdminSidebar */}
        <aside
          className={`hidden md:flex sticky top-0 h-screen shrink-0 transition-[width] duration-200 ease-out ${
            collapsed ? 'w-[80px]' : 'w-[236px]'
          }`}
        >
          <div className="flex h-full w-full flex-col justify-between gap-3 overflow-hidden bg-white/75 px-3 py-4 backdrop-blur-xl shadow-[10px_0_30px_-20px_rgba(70,40,160,0.25)]">
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              {/* Logo + collapse toggle — single fixed-height row so collapsing never jumps */}
              <div className={`flex h-9 shrink-0 items-center justify-between ${collapsed ? 'px-0.5' : 'px-1.5'}`}>
                <Link href="/dashboard" aria-label="PGPass home" className="flex shrink-0 items-center press">
                  {collapsed ? <LogoMark size={24} /> : <Logo size={32} />}
                </Link>
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  aria-pressed={collapsed}
                  title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-brand-50 hover:text-brand-700 press"
                >
                  {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
                </button>
              </div>

              {!collapsed && (
                <div className="shrink-0">
                  <PropertySwitcher />
                </div>
              )}

              <nav
                className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto py-0.5 pr-1.5 sidebar-scroll"
                aria-label="Owner"
              >
                {visibleFor(navLinks).map((item) => {
                  const active = pendingPath
                    ? item.href === pendingPath
                    : pathname === item.href || pathname.startsWith(item.href + '/');
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={navClick(item.href, pathname)}
                      aria-current={active ? 'page' : undefined}
                      title={collapsed ? item.label : undefined}
                      className={`group flex h-10 w-full shrink-0 items-center gap-2.5 overflow-hidden rounded-2xl px-3.5 text-[13.5px] font-bold transition-colors press ${
                        active
                          ? 'bg-[linear-gradient(90deg,#E8DCFF_0%,#F6F1FF_100%)] text-ink shadow-[0_6px_16px_-10px_rgba(106,43,234,0.45)]'
                          : 'text-ink-2 hover:bg-brand-50/80 hover:text-brand-700'
                      }`}
                    >
                      <span
                        className={`grid h-7 w-7 shrink-0 place-items-center rounded-xl transition-colors ${
                          active
                            ? 'bg-[image:var(--grad-brand)] text-white shadow-[0_4px_10px_-4px_rgba(106,43,234,0.6)]'
                            : 'text-[#8E88B8] group-hover:text-brand'
                        }`}
                      >
                        <Icon className="h-[17px] w-[17px]" strokeWidth={active ? 2.25 : 2} />
                      </span>
                      <span
                        className={`min-w-0 flex-1 truncate whitespace-nowrap transition-opacity duration-150 ${
                          collapsed ? 'pointer-events-none opacity-0' : 'opacity-100'
                        }`}
                      >
                        {item.label}
                      </span>
                    </Link>
                  );
                })}
              </nav>
            </div>

            {collapsed ? (
              <div className="flex shrink-0 flex-col items-center gap-2 border-t border-line pt-2.5">
                <Link
                  href="/profile"
                  aria-current={pathname === '/profile' ? 'page' : undefined}
                  title={isStaff ? 'Warden / Staff' : 'PG Owner'}
                  className="grid h-10 w-10 place-items-center rounded-2xl transition-colors hover:bg-brand-50 press"
                >
                  <Avatar name={avatarName} src={avatarUrl} size="sm" />
                </Link>
                <button
                  type="button"
                  onClick={signOut}
                  aria-label="Sign out"
                  title="Sign out"
                  className="grid h-10 w-10 place-items-center rounded-2xl text-ink-2 transition-colors hover:bg-danger-bg hover:text-danger-ink press"
                >
                  <LogOut className="h-[18px] w-[18px]" />
                </button>
              </div>
            ) : (
              <div className="shrink-0 rounded-[22px] bg-[linear-gradient(155deg,#F3ECFF_0%,#E4D4FF_100%)] p-3 shadow-[0_12px_26px_-16px_rgba(90,50,180,0.45)]">
                <Link
                  href="/profile"
                  aria-current={pathname === '/profile' ? 'page' : undefined}
                  className="flex items-center gap-2.5 rounded-xl p-1 transition-colors hover:bg-white/45 press"
                >
                  <Avatar name={avatarName} src={avatarUrl} size="md" />
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-extrabold text-ink">
                      {isStaff ? 'Warden / Staff' : 'PG Owner'}
                    </span>
                    <span className="block truncate text-[11px] font-semibold text-brand-700">
                      View profile
                    </span>
                  </div>
                </Link>
                <button
                  type="button"
                  onClick={signOut}
                  aria-label="Sign out"
                  className="mt-2 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-[image:var(--grad-brand)] px-3 text-[12px] font-bold text-white shadow-[var(--shadow-brand)] press"
                >
                  <span>Sign Out</span>
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* Main column. The shared GlobalHeader (logo · bell · profile,
            transparent→frosted on scroll) sits on top of EVERY page. */}
        <PageHeaderProvider>
          <div className="flex-1 flex flex-col min-w-0 w-full">
            <GlobalHeader
              logoHref="/dashboard"
              avatarName={avatarName}
              avatarUrl={avatarUrl}
              unreadCount={unreadCount}
              onBell={() => router.push('/notifications')}
              onProfile={() => router.push('/profile')}
              maxWidth="max-w-6xl"
              hideLogoOnDesktop
            />

            {/* overflow-x-CLIP (not hidden): `hidden` turns <main> into a scroll
                container, which silently breaks position:sticky page headers.
                Bottom padding clears the fixed tab bar + home-indicator inset. */}
            <main className="mx-auto flex-1 overflow-x-clip px-4 sm:px-6 lg:px-8 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-3 md:pb-7 w-full max-w-[1600px]">
              <div className="animate-fade-up">
                <NavPendingContent>{children}</NavPendingContent>
              </div>
            </main>
          </div>
        </PageHeaderProvider>

        {/* Bottom navigation — Home · Beds · (+) · Residents · More. */}
        <BottomTabBar
          primary={visibleFor(bottomTabs)}
          center={{
            label: 'Quick Actions',
            icon: Plus,
            items: visibleFor([
              byHref('/beds'),
              { ...byHref('/maintenance'), icon3d: 'wrench-orange', tint: 'peach' },
              { ...byHref('/expenses'), icon3d: 'wallet', tint: 'violet' },
              { ...byHref('/notices'), icon3d: 'bell', tint: 'peach' },
              { ...byHref('/guests'), icon3d: 'bed-teal', tint: 'mint' },
              { ...byHref('/visitors'), icon3d: 'user-add', tint: 'sky' },
            ]),
          }}
          more={visibleFor(navLinks.filter((l) => !bottomTabHrefs.includes(l.href)))}
          footer={
            <div className="grid grid-cols-2 gap-2.5">
              <Link
                href="/profile"
                className="flex items-center justify-center gap-1.5 rounded-full border border-[#EEE8FD] bg-white py-3 text-sm font-bold text-brand-700 shadow-[0_6px_14px_-10px_rgba(70,40,160,0.4)] press"
              >
                <UserRound className="h-4 w-4" />
                <span>My Profile</span>
              </Link>
              <button
                type="button"
                onClick={signOut}
                className="flex items-center justify-center gap-1.5 rounded-full border border-[#EEE8FD] bg-white py-3 text-sm font-bold text-ink-2 shadow-[0_6px_14px_-10px_rgba(70,40,160,0.4)] transition-colors hover:bg-danger-bg hover:text-danger-ink press"
              >
                <LogOut className="h-4 w-4" />
                <span>Sign Out</span>
              </button>
            </div>
          }
        />
      </div>
    </OwnerSessionProvider>
  );
}
