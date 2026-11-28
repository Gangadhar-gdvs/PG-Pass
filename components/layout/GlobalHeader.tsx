'use client';

import React from 'react';
import Link from 'next/link';
import { Logo } from '@/components/brand/Logo';
import { Avatar } from '@/components/ui/avatar';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { useScrolled } from '@/hooks/useScrolled';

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

  return (
    <header
      className={`sticky top-0 z-30 transition-colors duration-200 ${
        scrolled
          ? 'border-b border-[#EEE8FD] bg-white/90 backdrop-blur shadow-[0_10px_30px_-14px_rgba(70,40,160,0.30)]'
          : 'border-b border-transparent bg-transparent shadow-none'
      }`}
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
    >
      <div className={`mx-auto flex w-full items-center justify-between gap-3 px-4 py-2.5 sm:px-6 ${maxWidth}`}>
        <Link
          href={logoHref}
          aria-label="PGPass home"
          className={`press ${hideLogoOnDesktop ? 'md:hidden' : ''}`}
        >
          <Logo size={34} />
        </Link>
        {/* Spacer keeps bell+avatar right-aligned when the logo is hidden on desktop. */}
        {hideLogoOnDesktop && <span className="hidden md:block" aria-hidden="true" />}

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
