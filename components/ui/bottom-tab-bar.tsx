'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, Plus, X } from 'lucide-react';
import { IconTile, type Icon3DName, type Tint } from '@/components/brand/Icon3D';
import { lockPageScroll } from '@/lib/client/scrollLock';

export interface TabItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number; fill?: string; fillOpacity?: number }>;
  /** 3D icon used for this destination inside the More / quick sheets. */
  icon3d?: Icon3DName;
  tint?: Tint;
  /** Short helper line in sheets. */
  description?: string;
  /** Active only on this exact path (e.g. a panel root like `/admin`, which
   *  every other page of that panel lives under). */
  exact?: boolean;
  /** Small count shown on the item in the Menu / quick sheets (and as a dot on More). */
  badge?: number;
}

export interface CenterAction {
  label: string;
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  /** Either run a callback… */
  onClick?: () => void;
  /** …or open a quick-actions sheet with these destinations. */
  items?: TabItem[];
}

/**
 * Bottom navigation from the reference screens: a frosted white bar with
 * rounded top, icon + label tabs (active = violet with an underline marker),
 * and a raised violet gradient FAB in the middle wrapped in a white halo.
 * Overflow destinations live in a "More" sheet of 3D tiles.
 */
export function BottomTabBar({
  primary,
  more = [],
  center,
  footer,
}: {
  primary: TabItem[];
  more?: TabItem[];
  center?: CenterAction;
  footer?: React.ReactNode;
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  // A route change always closes the sheets. Grid items close them on tap, but
  // a link in the menu's `footer` (e.g. "My Profile") did not: the sheet stayed
  // open over the new page and kept it scroll-locked. (Adjust-during-render, not
  // an effect.)
  const [sheetPath, setSheetPath] = useState(pathname);
  if (pathname !== sheetPath) {
    setSheetPath(pathname);
    setMenuOpen(false);
    setQuickOpen(false);
  }
  // While the Menu / quick-action sheet is open the page behind must not scroll
  // (it did: only the sheet was on top, nothing locked the page).
  const sheetOpen = menuOpen || quickOpen;
  // Publish the bar's live height as --bottom-nav-h so phone drawers can end
  // ABOVE it (the tabs stay visible and usable while a drawer is open).
  const navRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const root = document.documentElement;
    const publish = () => {
      // Hidden on md+ (`md:hidden` → display:none). NOT offsetParent: that is
      // always null for a position:fixed element.
      const h = getComputedStyle(el).display === 'none' ? 0 : el.getBoundingClientRect().height;
      root.style.setProperty('--bottom-nav-h', `${Math.round(h)}px`);
    };
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    window.addEventListener('resize', publish);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', publish);
      root.style.removeProperty('--bottom-nav-h');
    };
  }, []);
  useEffect(() => {
    if (!sheetOpen) return;
    const unlock = lockPageScroll();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setQuickOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      unlock();
    };
  }, [sheetOpen]);
  // Optimistic navigation feedback: the tapped tab lights up IMMEDIATELY (before
  // the route commits) so on a slow network the user sees the tap registered.
  // We remember the pathname AT TAP TIME; the optimistic highlight is cleared as
  // soon as the pathname CHANGES at all — whether the route landed on the tapped
  // tab, a different tab (rapid re-tap), or a redirect. Clearing only on an exact
  // match used to leave the highlight STUCK on the wrong tab after a rapid
  // double-tap or a redirect, so the bar showed a tab you weren't actually on.
  // Match on the path only (links may carry `?pgp_u=` for the account slot);
  // `exact` items never match their sub-pages.
  const exactHrefs = new Set(
    [...primary, ...more, ...(center?.items ?? [])].filter((i) => i.exact).map((i) => i.href)
  );
  const matchesPath = (href: string) => {
    const path = href.split('?')[0];
    return pathname === path || (!exactHrefs.has(href) && pathname.startsWith(path + '/'));
  };
  const [pending, setPending] = useState<{ href: string; from: string } | null>(null);
  if (pending && (pathname !== pending.from || matchesPath(pending.href))) {
    // Navigation resolved (pathname moved) OR we're already on the target.
    setPending(null);
  }
  const pendingHref = pending?.href ?? null;
  const startPending = (href: string) => setPending({ href, from: pathname });
  const isActive = (href: string) => (pendingHref ? pendingHref === href : matchesPath(href));

  // Safety net: if a navigation never resolves (a redirect back to the same
  // route, a cancelled/failed nav), the render-time clear above never fires and
  // the optimistic highlight would stick forever. Clear it after a short window
  // so the bar always falls back to the real `pathname`.
  useEffect(() => {
    if (!pending) return;
    const id = setTimeout(() => setPending(null), 2500);
    return () => clearTimeout(id);
  }, [pending]);

  const primaryActive = primary.some((p) => isActive(p.href));
  const moreActive = !primaryActive && more.some((m) => isActive(m.href));

  const tabShell = (active: boolean, label: string, children: React.ReactNode) => (
    <span className="relative flex min-w-[56px] flex-col items-center justify-center gap-1 pt-1 pb-2">
      <span className={active ? 'text-brand' : 'text-faint'}>{children}</span>
      <span className={`text-[11px] leading-none ${active ? 'font-bold text-brand-700' : 'font-semibold text-muted'}`}>
        {label}
      </span>
      <span
        aria-hidden
        className={`absolute -bottom-0.5 h-[3px] rounded-full bg-[image:var(--grad-brand)] transition-all duration-300 ${
          active ? 'w-9 opacity-100' : 'w-0 opacity-0'
        }`}
      />
    </span>
  );

  const renderTab = (item: TabItem) => {
    const Icon = item.icon;
    const active = isActive(item.href);
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={() => startPending(item.href)}
        aria-current={active ? 'page' : undefined}
        className="flex flex-1 justify-center press"
      >
        {tabShell(
          active,
          item.label,
          <Icon
            className="h-6 w-6"
            strokeWidth={active ? 2.3 : 2}
            fill={active ? 'currentColor' : 'none'}
            fillOpacity={active ? 0.16 : 0}
          />
        )}
      </Link>
    );
  };

  const leftCount = center ? Math.ceil(Math.min(primary.length, 4) / 2) : 0;
  const leftTabs = center ? primary.slice(0, leftCount) : primary.slice(0, 4);
  const rightTabs = center ? primary.slice(leftCount, 4) : [];

  const onCenter = () => {
    if (!center) return;
    if (center.onClick) center.onClick();
    else if (center.items?.length) setQuickOpen(true);
  };
  const CenterIcon = center?.icon || Plus;

  const sheetGrid = (items: TabItem[], onPick: () => void) => (
    <div className="grid grid-cols-3 gap-2.5">
      {items.map((item) => {
        const Icon = item.icon;
        const active = isActive(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => {
              startPending(item.href);
              onPick();
            }}
            className={`tint-card tint-${item.tint || 'violet'} relative flex flex-col items-center justify-center gap-2 px-1.5 py-3.5 text-center press ${
              active ? 'ring-2 ring-brand/60' : ''
            }`}
          >
            {item.icon3d ? (
              <IconTile icon={item.icon3d} tint={item.tint || 'violet'} size={44} className="!bg-white/70 !shadow-none" />
            ) : (
              <span className="grid h-11 w-11 place-items-center rounded-2xl bg-white/70 text-brand">
                <Icon className="h-6 w-6" />
              </span>
            )}
            <span className="text-[12px] font-bold leading-tight text-ink">{item.label}</span>
            {!!item.badge && item.badge > 0 && (
              <span className="absolute right-2 top-2 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[image:var(--grad-brand)] px-1 text-[10px] font-bold text-white ring-2 ring-white font-mono-numbers">
                {item.badge}
              </span>
            )}
          </Link>
        );
      })}
    </div>
  );

  const sheet = (title: string, onClose: () => void, children: React.ReactNode) => (
    <div className="md:hidden fixed inset-0 z-50 overscroll-none" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 touch-none bg-[#1A1458]/35 backdrop-blur-[3px] animate-fade" onClick={onClose} />
      <div
        className="absolute inset-x-0 bottom-0 flex max-h-[85dvh] flex-col overflow-hidden rounded-t-[30px] border border-white bg-[linear-gradient(180deg,#F9F6FF_0%,#F0EAFF_100%)] px-4 pt-2.5 shadow-[0_-20px_60px_-20px_rgba(40,20,120,0.5)] animate-sheet"
        style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}
      >
        <div aria-hidden className="pointer-events-none absolute -top-16 -right-10 h-44 w-44 rounded-full bg-[#C9B0FF]/40 blur-3xl" />
        <div className="relative flex justify-center pb-2">
          <span className="h-1.5 w-11 rounded-full bg-[#D5CBF5]" />
        </div>
        <div className="relative mb-4 flex items-center justify-between">
          <span className="text-[17px] font-extrabold tracking-[-0.015em] text-ink">{title}</span>
          <button
            type="button"
            onClick={onClose}
            className="grid h-10 w-10 place-items-center rounded-full bg-white text-ink-2 shadow-[0_6px_14px_-8px_rgba(70,40,160,0.4)] press"
            aria-label="Close menu"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>
        {/* The menu itself scrolls (long owner menu on small phones) and its
            scroll never chains to the page behind. */}
        <div className="relative -mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-1">{children}</div>
      </div>
    </div>
  );

  return (
    <>
      <nav ref={navRef} className="md:hidden fixed inset-x-0 bottom-0 z-40" aria-label="Primary">
        {/* Solid bar that fills to the very bottom edge (incl. the home-indicator
            safe area) — no translucent gap below it. The centre action sits
            INSIDE the bar (no overflowing halo). */}
        <div
          className="relative flex items-center justify-around rounded-t-[26px] border-t border-[#EEE8FD] bg-white px-1.5 pt-2 shadow-[0_-10px_30px_-14px_rgba(70,40,160,0.30)]"
          style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
        >
          {leftTabs.map(renderTab)}

          {center && (
            <div className="flex flex-1 justify-center">
              <button
                type="button"
                onClick={onCenter}
                aria-label={center.label}
                className="relative grid h-14 w-14 place-items-center rounded-full bg-[image:var(--grad-brand)] text-white shadow-[0_10px_20px_-8px_rgba(106,43,234,0.65),inset_0_1px_0_rgba(255,255,255,0.35)] ring-4 ring-brand-50 press"
              >
                <span aria-hidden className="absolute inset-x-3 top-1 h-1/3 rounded-full bg-white/25 blur-[2px]" />
                <CenterIcon className="relative h-6 w-6" strokeWidth={2.6} />
              </button>
            </div>
          )}

          {rightTabs.map(renderTab)}

          {more.length > 0 && (
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="More"
              aria-expanded={menuOpen}
              className="flex flex-1 justify-center press"
            >
              {tabShell(
                moreActive,
                'More',
                <Menu
                  className="h-6 w-6"
                  strokeWidth={moreActive ? 2.6 : 2.2}
                />
              )}
            </button>
          )}
        </div>
      </nav>

      {menuOpen &&
        sheet(
          'Menu',
          () => setMenuOpen(false),
          <>
            {sheetGrid(more, () => setMenuOpen(false))}
            {footer && (
              // Close at once when a footer link is tapped (same as grid items).
              <div
                className="mt-4 border-t border-white/80 pt-4"
                onClickCapture={(e) => {
                  if ((e.target as HTMLElement).closest('a[href]')) setMenuOpen(false);
                }}
              >
                {footer}
              </div>
            )}
          </>
        )}

      {quickOpen &&
        center?.items &&
        sheet(center.label, () => setQuickOpen(false), sheetGrid(center.items, () => setQuickOpen(false)))}
    </>
  );
}
