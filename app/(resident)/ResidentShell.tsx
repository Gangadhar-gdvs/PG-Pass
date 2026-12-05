'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import {
  getTabSlot,
  installPanelFetchInterceptor,
  setTabExpectedUid,
  setTabSlot,
  syncSlotQueryParam,
  withSlotParam,
} from '@/lib/client/tabSession';
import type { PanelSlot } from '@/lib/constants/limits';
import { useSessionExpiryRedirect } from '@/hooks/useSessionExpiryRedirect';
import { BottomTabBar } from '@/components/ui/bottom-tab-bar';
import { IdleLogout } from '@/components/auth/IdleLogout';
import { Avatar } from '@/components/ui/avatar';
import { Drawer } from '@/components/ui/drawer';
import { Icon3D } from '@/components/brand/Icon3D';
import { GlobalHeader } from '@/components/layout/GlobalHeader';
import { PageHeaderProvider } from '@/components/layout/PageHeaderContext';
import { useNotifications } from '@/hooks/useNotifications';
import { Home, Search, LogOut, Compass, Inbox, Bell } from 'lucide-react';
import { NavPendingContent } from '@/components/ui/nav-pending-content';

export function ResidentShell({
  slot = 0,
  uid,
  children,
}: {
  slot?: PanelSlot;
  /** The resident this tab was server-rendered for (see setTabExpectedUid). */
  uid?: string;
  children: React.ReactNode;
}) {
  // Before any child effect fires an API call: this tab acts ONLY as this uid.
  React.useLayoutEffect(() => {
    setTabExpectedUid('resident', uid);
  }, [uid]);
  const { user, logout } = useAuth({ panel: 'resident', slot });
  // Already allowed notifications on this device? Attach them to THIS account
  // (logout detaches them, so a shared phone never gets someone else's pushes).
  React.useEffect(() => {
    if (!user?.uid) return;
    void import('@/lib/client/push').then((m) => m.resyncPush());
  }, [user?.uid]);
  const router = useRouter();
  const pathname = usePathname();
  // A 401 from any API call (expired/revoked session) reloads → server layout
  // redirects to /resident/login instead of the resident being stuck.
  useSessionExpiryRedirect();
  const { unreadCount } = useNotifications();
  const [profileOpen, setProfileOpen] = useState(false);

  React.useEffect(() => {
    installPanelFetchInterceptor();
    const pinnedSlot = getTabSlot('resident');
    if (pinnedSlot !== null && pinnedSlot !== slot) {
      window.location.replace(
        withSlotParam(window.location.pathname + window.location.search, pinnedSlot)
      );
      return;
    }
    setTabSlot('resident', slot);
    syncSlotQueryParam(slot);
  }, [slot, pathname]);

  const signOut = async () => {
    await logout();
    if (typeof window !== 'undefined') {
      window.location.replace('/resident/login');
    } else {
      router.replace('/resident/login');
    }
  };

  const name = user?.displayName || user?.phoneNumber || 'Resident';

  return (
    <div className="theme-resident min-h-screen flex flex-col">
      <IdleLogout role="resident" slot={slot} redirectTo="/resident/login" />

      <PageHeaderProvider>
        {/* Shared global app bar on every page — logo·bell·profile (or the page's
            icon+title on inner pages), transparent at top and solid-on-scroll. */}
        <GlobalHeader
          logoHref="/resident/home"
          avatarName={name}
          unreadCount={unreadCount}
          onBell={() => router.push('/resident/notifications')}
          onProfile={() => setProfileOpen(true)}
          maxWidth="max-w-[1600px]"
        />

        {/* overflow-x-CLIP keeps sticky page headers working (hidden would not). */}
        <main className="flex-1 overflow-x-clip px-4 sm:px-6 lg:px-8 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-3 max-w-[1600px] mx-auto w-full">
          <div className="animate-fade-up">
            <NavPendingContent>{children}</NavPendingContent>
          </div>
        </main>
      </PageHeaderProvider>

      <BottomTabBar
        primary={[
          { href: '/resident/home', label: 'Home', icon: Home },
          { href: '/resident/discover', label: 'Discover', icon: Compass },
          { href: '/resident/requests', label: 'Requests', icon: Inbox },
          { href: '/resident/notifications', label: 'Alerts', icon: Bell },
        ]}
        center={{ label: 'Find a PG', icon: Search, onClick: () => router.push('/resident/discover') }}
      />

      <Drawer isOpen={profileOpen} onClose={() => setProfileOpen(false)} title="Profile" width="sm">
        <div className="space-y-4">
          <div className="app-card flex items-center gap-3 p-4">
            <Avatar name={name} size="lg" />
            <div className="min-w-0">
              <span className="block truncate text-[15px] font-extrabold text-ink">{user?.displayName || 'Resident'}</span>
              {user?.phoneNumber && (
                <span className="block truncate font-mono-numbers text-[13px] font-medium text-muted">{user.phoneNumber}</span>
              )}
            </div>
          </div>
          <Link
            href="/resident/discover"
            onClick={() => setProfileOpen(false)}
            className="tint-card tint-sky flex items-center gap-3 p-4 press"
          >
            <Icon3D name="home-blue" size={32} />
            <div className="min-w-0">
              <span className="block text-[15px] font-extrabold text-ink">Discover PGs</span>
              <span className="block text-xs font-medium text-ink-2/75">Find and join a PG near you</span>
            </div>
          </Link>
          <button
            type="button"
            onClick={signOut}
            className="flex w-full items-center justify-center gap-1.5 rounded-full border border-[#EEE8FD] bg-white py-3 text-sm font-bold text-ink-2 shadow-[0_6px_14px_-10px_rgba(70,40,160,0.4)] transition-colors hover:bg-danger-bg hover:text-danger-ink press"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </Drawer>
    </div>
  );
}
