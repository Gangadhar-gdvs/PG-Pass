'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { isNavStillPending, navClick, useNavPending } from '@/lib/client/navPending';
import { LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Logo, LogoMark } from '@/components/brand/Logo';
import { Icon3D } from '@/components/brand/Icon3D';
import { adminHref } from './adminHref';
import type { AdminNavDef, AdminSection } from './adminTypes';

/**
 * Desktop floating frosted sidebar. Each item is a real route link (works on
 * both the `/admin/*` main host and the rewritten admin host via `adminHref`).
 * Items are pre-filtered by the shell to what the admin may open.
 */
export function AdminSidebar({
  items,
  active,
  roleLabel,
  onLogout,
  collapsed,
  onToggleCollapse,
}: {
  items: AdminNavDef[];
  active: AdminSection;
  roleLabel: string;
  onLogout: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}) {
  const pathname = usePathname();
  const navPending = useNavPending();
  const pendingPath = isNavStillPending(navPending, pathname) ? navPending.path : null;
  return (
    <aside
      className={`hidden md:flex sticky top-0 h-screen shrink-0 transition-[width] duration-200 ease-out ${
        collapsed ? 'w-[80px]' : 'w-[236px]'
      }`}
    >
      <div className="flex h-full w-full flex-col justify-between gap-3 overflow-hidden bg-white/75 px-3 py-4 backdrop-blur-xl shadow-[10px_0_30px_-20px_rgba(70,40,160,0.25)]">
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {/* Logo + collapse toggle — single fixed-height row so collapsing never jumps */}
          <div className={`flex h-9 shrink-0 items-center justify-between ${collapsed ? 'px-0.5' : 'px-1.5'}`}>
            <Link
              href={adminHref('/')}
              aria-label="PGPass Admin Dashboard"
              className="flex shrink-0 items-center text-left press"
            >
              {collapsed ? <LogoMark size={24} /> : <Logo size={32} />}
            </Link>
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-pressed={collapsed}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-2 transition-colors hover:bg-brand-50 hover:text-brand-700 press"
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
          </div>

          <nav
            className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto py-0.5 pr-1.5 sidebar-scroll"
            aria-label="Admin navigation"
          >
            {items.map((item) => {
              const href = adminHref(item.path);
              // A tapped item lights up at once (same state the page area uses).
              const isActive = pendingPath ? href.split('?')[0] === pendingPath : item.id === active;
              const Icon = item.icon;
              return (
                <Link
                  key={item.id}
                  href={href}
                  onClick={navClick(href, pathname)}
                  aria-current={isActive ? 'page' : undefined}
                  title={collapsed ? item.label : undefined}
                  className={`group relative flex h-10 w-full shrink-0 items-center gap-2.5 overflow-hidden rounded-2xl px-3.5 text-left text-[13.5px] font-bold transition-colors press ${
                    isActive
                      ? 'bg-[linear-gradient(90deg,#E8DCFF_0%,#F6F1FF_100%)] text-ink shadow-[0_6px_16px_-10px_rgba(106,43,234,0.45)]'
                      : 'text-ink-2 hover:bg-brand-50/80 hover:text-brand-700'
                  }`}
                >
                  <span
                    className={`grid h-7 w-7 shrink-0 place-items-center rounded-xl transition-colors ${
                      isActive
                        ? 'bg-[image:var(--grad-brand)] text-white shadow-[0_4px_10px_-4px_rgba(106,43,234,0.6)]'
                        : 'text-[#8E88B8] group-hover:text-brand'
                    }`}
                  >
                    <Icon className="h-[17px] w-[17px]" strokeWidth={isActive ? 2.25 : 2} />
                  </span>
                  <span
                    className={`min-w-0 flex-1 truncate whitespace-nowrap transition-opacity duration-150 ${
                      collapsed ? 'pointer-events-none opacity-0' : 'opacity-100'
                    }`}
                  >
                    {item.label}
                  </span>
                  {!collapsed && item.count !== undefined && (
                    <span
                      className={`grid h-5 min-w-5 shrink-0 place-items-center rounded-full px-1.5 text-[10.5px] font-bold font-mono-numbers ${
                        item.countTone === 'danger' ? 'bg-danger text-white' : 'bg-brand-100 text-brand-700'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                  {collapsed && item.count !== undefined && (
                    <span
                      aria-hidden="true"
                      className={`absolute right-1.5 top-1.5 h-2 w-2 rounded-full ${
                        item.countTone === 'danger' ? 'bg-danger' : 'bg-brand'
                      }`}
                    />
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Bottom status / sign-out card matching reference sidebar */}
        {collapsed ? (
          <div className="flex shrink-0 flex-col items-center gap-2 border-t border-line pt-2.5">
            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              aria-label="Sign out"
              className="grid h-10 w-10 place-items-center rounded-2xl text-ink-2 transition-colors hover:bg-danger-bg hover:text-danger-ink press"
            >
              <LogOut className="h-[18px] w-[18px]" />
            </button>
          </div>
        ) : (
          <div className="shrink-0 rounded-[22px] bg-[linear-gradient(155deg,#F3ECFF_0%,#E4D4FF_100%)] p-3.5 text-center shadow-[0_12px_26px_-16px_rgba(90,50,180,0.45)]">
            <div className="mx-auto grid h-9 w-9 place-items-center">
              <Icon3D name="star" size={32} />
            </div>
            <div className="mt-1 text-[13px] font-extrabold text-ink">{roleLabel}</div>
            <p className="mt-0.5 text-[11px] font-medium text-ink-2/80">Platform console &amp; audit</p>
            <button
              type="button"
              onClick={onLogout}
              className="mt-2.5 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-[image:var(--grad-brand)] px-3 text-[12px] font-bold text-white shadow-[var(--shadow-brand)] press"
            >
              <span>Sign Out</span>
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
