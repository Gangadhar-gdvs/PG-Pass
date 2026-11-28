'use client';

import React from 'react';
import { useOwnerAvatarUrl } from '@/lib/client/ownerAvatar';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import { useSessionExpiryRedirect } from '@/hooks/useSessionExpiryRedirect';
import { OwnerSessionProvider, OwnerSession } from '@/hooks/useOwner';
import {
  LayoutDashboard,
  Users,
  Settings,
  LogOut,
  CreditCard,
  UserCheck,
  BarChart3,
  Wrench,
  Wallet,
  BedDouble,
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
import { Icon3D } from '@/components/brand/Icon3D';
import { canAccessPage } from '@/lib/constants/navAccess';

const navLinks: TabItem[] = [
  { href: '/dashboard', label: 'Bed Inventory', icon: LayoutDashboard, icon3d: 'bed', tint: 'sky' },
  { href: '/tenants', label: 'Residents', icon: Users, icon3d: 'users', tint: 'violet' },
  { href: '/guests', label: 'Guests', icon: BedDouble, icon3d: 'bed-teal', tint: 'mint' },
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


export function OwnerShell({
  session,
  children,
}: {
  session: OwnerSession;
  children: React.ReactNode;
}) {
  const { user, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  // A 401 from any API call (expired/revoked session) reloads → server layout
  // redirects to the correct login instead of the user being stuck.
  useSessionExpiryRedirect();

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
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCollapsed(localStorage.getItem('pgpass_sidebar_collapsed') === '1');
    } catch {
      /* ignore */
    }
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
      <IdleLogout role={session.role} redirectTo="/login" />
      <div className="theme-owner min-h-screen text-ink flex flex-col md:flex-row">
        {/* Desktop sidebar — floating frosted panel. Collapses to an icon-only
            rail (persisted) for users who want more horizontal space. */}
        <aside
          className={`hidden md:flex sticky top-0 h-screen shrink-0 p-4 pr-0 transition-[width] duration-200 ${
            collapsed ? 'w-[88px]' : 'w-[272px]'
          }`}
        >
          <div className="app-card flex h-full w-full flex-col justify-between overflow-hidden rounded-[28px] p-3">
            <div className="flex min-h-0 flex-col gap-4">
              {/* Logo + collapse toggle */}
              <div className={`flex items-center ${collapsed ? 'flex-col gap-2' : 'justify-between'} px-1 pt-1`}>
                <Link href="/dashboard" aria-label="PGPass home" className="flex items-center">
                  {collapsed ? <LogoMark size={34} /> : <Logo size={36} />}
                </Link>
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  aria-pressed={collapsed}
                  title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-ink-2 transition-colors hover:bg-brand-50 hover:text-brand-700 press"
                >
                  {collapsed ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
                </button>
              </div>

              {!collapsed && (
                <>
                  <div className="flex items-center gap-2 rounded-2xl bg-[image:var(--grad-brand-soft)] px-3 py-2.5 border border-white">
                    <Icon3D name="building" size={26} />
                    <div className="min-w-0">
                      <span className="block text-[10.5px] font-bold uppercase tracking-[0.08em] text-brand-700/80">
                        {isStaff ? 'Staff Console' : 'Owner Console'}
                      </span>
                      <span className="block text-[13px] font-bold text-ink truncate">Manage your PG</span>
                    </div>
                  </div>

                  <PropertySwitcher />
                </>
              )}

              <nav
                className={`-mx-1 flex min-h-0 flex-col gap-1 overflow-y-auto px-1 pb-2 no-scrollbar ${collapsed ? 'items-center' : ''}`}
                aria-label="Owner"
              >
                {visibleFor(navLinks).map((item) => {
                  const active = pathname === item.href || pathname.startsWith(item.href + '/');
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      title={collapsed ? item.label : undefined}
                      className={`group flex items-center rounded-2xl text-[13.5px] font-bold transition-all press ${
                        collapsed ? 'h-11 w-11 justify-center' : 'w-full gap-3 px-3 py-2.5'
                      } ${
                        active
                          ? 'bg-[image:var(--grad-brand)] text-white shadow-[0_10px_20px_-10px_rgba(106,43,234,0.65),inset_0_1px_0_rgba(255,255,255,0.3)]'
                          : 'text-ink-2 hover:bg-brand-50 hover:text-brand-700'
                      }`}
                    >
                      <Icon
                        className={`h-[19px] w-[19px] shrink-0 ${active ? 'text-white' : 'text-[#8E88B8] group-hover:text-brand'}`}
                        strokeWidth={active ? 2.3 : 2}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </Link>
                  );
                })}
              </nav>
            </div>

            <div className={`space-y-3 border-t border-line pt-4 ${collapsed ? 'flex flex-col items-center' : ''}`}>
              <Link
                href="/profile"
                aria-current={pathname === '/profile' ? 'page' : undefined}
                title={collapsed ? (isStaff ? 'Warden / Staff' : 'PG Owner') : undefined}
                className={`flex items-center rounded-2xl transition-colors hover:bg-brand-50 press ${
                  collapsed ? 'justify-center p-1' : 'w-full gap-2.5 px-1.5 py-1.5'
                } ${pathname === '/profile' ? 'bg-brand-50' : ''}`}
              >
                <Avatar name={avatarName} src={avatarUrl} size="md" />
                {!collapsed && (
                  <div className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-bold text-ink">{isStaff ? 'Warden / Staff' : 'PG Owner'}</span>
                    <span className="block truncate text-[11.5px] font-semibold text-brand-700">View profile</span>
                  </div>
                )}
              </Link>
              <button
                type="button"
                onClick={signOut}
                aria-label="Sign out"
                title={collapsed ? 'Sign out' : undefined}
                className={`flex items-center justify-center gap-1.5 rounded-full border border-[#EEE8FD] bg-white/80 text-[13px] font-bold text-ink-2 shadow-[0_6px_14px_-10px_rgba(70,40,160,0.4)] transition-colors hover:border-danger-line hover:bg-danger-bg hover:text-danger-ink press ${
                  collapsed ? 'h-10 w-10' : 'w-full py-2.5'
                }`}
              >
                <LogOut className="h-4 w-4" />
                {!collapsed && <span>Sign Out</span>}
              </button>
            </div>
          </div>
        </aside>

        {/* Main column. The shared GlobalHeader (logo · bell · profile,
            transparent→solid on scroll) sits on top of EVERY page. On desktop the
            logo is hidden (the sidebar already has one) but bell + profile stay. */}
        <PageHeaderProvider>
          <div className="flex-1 flex flex-col min-w-0 max-w-7xl w-full">
            <GlobalHeader
              logoHref="/dashboard"
              avatarName={avatarName}
              avatarUrl={avatarUrl}
              unreadCount={unreadCount}
              onBell={() => router.push('/notifications')}
              onProfile={() => router.push('/profile')}
              maxWidth="max-w-7xl"
              hideLogoOnDesktop
            />

            {/* overflow-x-CLIP (not hidden): `hidden` turns <main> into a scroll
                container, which silently breaks position:sticky page headers.
                Bottom padding clears the fixed tab bar + home-indicator inset. */}
            <main className="flex-1 overflow-x-clip px-4 sm:px-6 lg:px-8 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-3 md:pb-7 w-full">
              <div className="animate-fade-up">{children}</div>
            </main>
          </div>
        </PageHeaderProvider>

        {/* Bottom navigation — Home · Residents · (+) · Stats · More, like the refs. */}
        <BottomTabBar
          primary={visibleFor([
            { href: '/dashboard', label: 'Home', icon: LayoutDashboard },
            { href: '/tenants', label: 'Residents', icon: Users },
            { href: '/analytics', label: 'Stats', icon: BarChart3 },
          ])}
          center={{
            label: 'Quick Actions',
            icon: Plus,
            items: visibleFor([
              { ...byHref('/dashboard'), label: 'Beds & Rent', icon3d: 'bed', tint: 'sky' },
              { ...byHref('/maintenance'), icon3d: 'wrench-orange', tint: 'peach' },
              { ...byHref('/expenses'), icon3d: 'wallet', tint: 'violet' },
              { ...byHref('/notices'), icon3d: 'bell', tint: 'peach' },
              { ...byHref('/guests'), icon3d: 'bed-teal', tint: 'mint' },
              { ...byHref('/visitors'), icon3d: 'user-add', tint: 'sky' },
            ]),
          }}
          more={visibleFor(
            navLinks.filter((l) => !['/dashboard', '/tenants', '/analytics'].includes(l.href))
          )}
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
