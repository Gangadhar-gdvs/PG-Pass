'use client';

import { useSyncExternalStore } from 'react';

/**
 * Shared "a tab / menu link was just tapped" state for all three panels.
 *
 * Why: the App Router keeps the PREVIOUS page on screen until the next route
 * arrives (its loading.tsx is only instant once prefetched — often not yet on a
 * phone or a cold server). The tab bar used to light the new tab immediately
 * while the old page stayed, and reset the highlight after 2.5 s even if the
 * page was still loading. Now the tab bar, the desktop sidebars and the page
 * area (`NavPendingContent`) read ONE state: the tapped tab is highlighted AND
 * the content shows a loading skeleton until the new page's URL takes over.
 * A navigation that never lands (offline, failed) clears after 10 s.
 */
export interface NavPending {
  /** Where the tap is going (path only, no query). */
  path: string;
  /** The pathname when the tap happened. */
  from: string;
}

let state: NavPending | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();
const emit = () => subs.forEach((fn) => fn());

export function startNavPending(href: string, from: string): void {
  const path = href.split('?')[0].split('#')[0] || '/';
  if (path === from) return; // tapping the page you're on
  state = { path, from };
  if (timer) clearTimeout(timer);
  timer = setTimeout(clearNavPending, 10_000);
  emit();
}

export function clearNavPending(): void {
  if (!state) return;
  state = null;
  if (timer) clearTimeout(timer);
  emit();
}

export function useNavPending(): NavPending | null {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    () => state,
    () => null
  );
}

/** Still waiting = we're on the page we tapped FROM (the route hasn't moved yet). */
export function isNavStillPending(p: NavPending | null, pathname: string): p is NavPending {
  return !!p && pathname === p.from && pathname !== p.path;
}

/**
 * onClick for nav links: plain left-clicks only (a Cmd/Ctrl/middle click opens a
 * new tab and leaves this page as it is).
 */
export function navClick(href: string, from: string) {
  return (e: React.MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    startNavPending(href, from);
  };
}
