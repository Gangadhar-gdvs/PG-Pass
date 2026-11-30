'use client';

import React from 'react';
import Link from 'next/link';
import { Logo } from '@/components/brand/Logo';
import { Avatar } from '@/components/ui/avatar';
import { IconTile, type Icon3DName } from '@/components/brand/Icon3D';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { useScrolled } from '@/hooks/useScrolled';
import { usePageHeaderInfo } from '@/components/layout/PageHeaderContext';

/**
 * The shared global app bar for every page in all three panels (owner, resident,
 * admin) after login: branded logo (left) · notification bell + profile avatar
 * (right). Transparent at the top of the page (blends into the page like a
 * navbar); fades to a solid frosted background while scrolling.
 *
 * It owns the single sticky top + safe-area inset — per-page `PageHeader`s are
 * plain in-content headings, so there's no double bar and no z-index fight.
 *
 * `logoHref`/`onProfile` are wired per panel. On `md+`, owner hides the logo
 * (the desktop sidebar already shows one) but keeps bell + avatar reachable.
 */
export function GlobalHeader({
  logoHref,
  avatarName,
  avatarUrl = null,
  unreadCount,
  onBell,
  onProfile,
  maxWidth = 'max-w-2xl',
  hideLogoOnDesktop = false,
}: {
  logoHref: string;
  avatarName: string;
  avatarUrl?: string | null;
  unreadCount: number;
  onBell: () => void;
  onProfile: () => void;
  maxWidth?: string;
  hideLogoOnDesktop?: boolean;
}) {
  const scrolled = useScrolled(8);
  const page = usePageHeaderInfo();

  return (
    <header
      className={`sticky top-0 z-30 transition-all duration-200 ${
        scrolled
          ? 'border-b border-white/80 bg-white/80 backdrop-blur-md shadow-[0_10px_28px_-16px_rgba(70,40,160,0.28)]'
          : 'border-b border-transparent bg-transparent shadow-none'
      }`}
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
    >
      <div className={`mx-auto flex w-full items-center justify-between gap-3 px-4 py-2.5 sm:px-6 lg:px-8 ${maxWidth}`}>
        {page ? (
          // Inner page: show the page's icon + title (replaces the logo).
          <div className="flex min-w-0 items-center gap-2.5">
            {page.icon != null &&
              (isIconName(page.icon) ? (
                <IconTile icon={page.icon as Icon3DName} tint={page.tint ?? 'violet'} size={34} />
              ) : (
                <span className="shrink-0">{page.icon as React.ReactNode}</span>
              ))}
            <h1 className="truncate text-[18px] font-extrabold leading-tight tracking-[-0.02em] text-ink">
              {page.title}
            </h1>
          </div>
        ) : (
          // Home / no page title: the PGPass logo. Hidden on desktop for owner
          // (the sidebar already shows one); a spacer keeps the right group aligned.
          <>
            <Link
              href={logoHref}
              aria-label="PGPass home"
              className={`press ${hideLogoOnDesktop ? 'md:hidden' : ''}`}
            >
              <Logo size={34} />
            </Link>
            {hideLogoOnDesktop && <span className="hidden md:block" aria-hidden="true" />}
          </>
        )}

        <div className="flex shrink-0 items-center gap-2.5">
          <NotificationBell unreadCount={unreadCount} onClick={onBell} />
          <button
            type="button"
            onClick={onProfile}
            aria-label="Open profile"
            className="flex items-center rounded-full press"
          >
            <Avatar name={avatarName} src={avatarUrl} size="md" />
          </button>
        </div>
      </div>
    </header>
  );
}

/** A 3D icon name is a string; anything else is a React node. */
function isIconName(icon: unknown): boolean {
  return typeof icon === 'string';
}
