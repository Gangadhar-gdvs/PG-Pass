'use client';

import {
  AuthPanel,
  PANEL_SLOTS,
  PANEL_SLOT_QUERY_PARAM,
  PanelSlot,
  getSlotsIndicatorCookieName,
  parsePanelSlot,
  parseSlotsIndicator,
} from '@/lib/constants/limits';

function tabSlotKey(panel: AuthPanel): string {
  return `pgpass_tab_slot_${panel}`;
}

export function currentClientPanel(): AuthPanel {
  if (typeof window === 'undefined') return 'owner';
  const pathname = window.location.pathname;
  if (pathname === '/admin' || pathname.startsWith('/admin/') || document.querySelector('.theme-admin')) {
    return 'admin';
  }
  if (pathname === '/resident' || pathname.startsWith('/resident/') || document.querySelector('.theme-resident')) {
    return 'resident';
  }
  return 'owner';
}

export function getTabSlot(panel: AuthPanel): PanelSlot | null {
  if (typeof window === 'undefined') return null;
  try {
    const activePanel = currentClientPanel();
    const urlSlot =
      activePanel === panel
        ? parsePanelSlot(new URLSearchParams(window.location.search).get(PANEL_SLOT_QUERY_PARAM))
        : null;
    if (urlSlot !== null) {
      sessionStorage.setItem(tabSlotKey(panel), String(urlSlot));
      return urlSlot;
    }
    return parsePanelSlot(sessionStorage.getItem(tabSlotKey(panel)));
  } catch {
    return null;
  }
}

export function setTabSlot(panel: AuthPanel, slot: PanelSlot): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(tabSlotKey(panel), String(slot));
  } catch {
    /* ignore */
  }
}

export function clearTabSlot(panel: AuthPanel): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(tabSlotKey(panel));
  } catch {
    /* ignore */
  }
}

function readCookieValue(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

export function readOccupiedSlots(panel: AuthPanel): PanelSlot[] {
  return parseSlotsIndicator(readCookieValue(getSlotsIndicatorCookieName(panel)));
}

/** Pick the first unused persistent account slot (`0..3`) for a panel, or `null` if full. */
export function pickNextFreeSlot(panel: AuthPanel): PanelSlot | null {
  const occupied = new Set(readOccupiedSlots(panel));
  for (const slot of PANEL_SLOTS) {
    if (!occupied.has(slot)) return slot;
  }
  return null;
}

/** Build a URL carrying `?pgp_u=<slot>` when `slot > 0` (keeps `slot === 0` URLs clean). */
export function withSlotParam(path: string, slot: PanelSlot | null | undefined): string {
  if (typeof window === 'undefined') {
    if (slot == null || slot === 0) return path;
    const sep = path.includes('?') ? '&' : '?';
    return `${path}${sep}${PANEL_SLOT_QUERY_PARAM}=${slot}`;
  }
  const url = new URL(path, window.location.origin);
  if (slot != null && slot > 0) {
    url.searchParams.set(PANEL_SLOT_QUERY_PARAM, String(slot));
  } else {
    url.searchParams.delete(PANEL_SLOT_QUERY_PARAM);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Keep `?pgp_u=<slot>` synced in the address bar when a tab uses slot `1..3`
 * so a browser F5 refresh carries the tab's account slot to Next.js SSR.
 */
export function syncSlotQueryParam(slot: PanelSlot | null): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    const existing = parsePanelSlot(url.searchParams.get(PANEL_SLOT_QUERY_PARAM));
    if (slot && slot > 0) {
      if (existing === slot) return;
      url.searchParams.set(PANEL_SLOT_QUERY_PARAM, String(slot));
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    } else if (existing !== null) {
      url.searchParams.delete(PANEL_SLOT_QUERY_PARAM);
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    /* ignore */
  }
}

let fetchInterceptorInstalled = false;

/**
 * Wrap `window.fetch` once so every same-origin call (both `apiClient` and
 * direct `fetch('/api/...')` / Next.js `<Link>` RSC prefetches) automatically
 * carries the active tab's `X-PGPass-Panel` and `X-PGPass-Slot` headers.
 */
export function installPanelFetchInterceptor(): void {
  if (typeof window === 'undefined' || fetchInterceptorInstalled) return;
  fetchInterceptorInstalled = true;
  const nativeFetch = window.fetch.bind(window);

  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      const urlStr =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const resolved = new URL(urlStr, window.location.origin);
      if (resolved.origin !== window.location.origin) {
        return nativeFetch(input, init);
      }

      const headers = new Headers(
        init?.headers ?? (typeof input !== 'string' && !(input instanceof URL) ? input.headers : undefined)
      );
      const panel = parsePanelFromHeader(headers.get('x-pgpass-panel')) ?? currentClientPanel();
      if (!headers.has('X-PGPass-Panel')) {
        headers.set('X-PGPass-Panel', panel);
      }
      if (!headers.has('X-PGPass-Slot')) {
        const slot = getTabSlot(panel);
        if (slot !== null) {
          headers.set('X-PGPass-Slot', String(slot));
        }
      }

      return nativeFetch(input, { ...init, headers });
    } catch {
      return nativeFetch(input, init);
    }
  };
}

function parsePanelFromHeader(value: string | null): AuthPanel | null {
  if (value === 'owner' || value === 'admin' || value === 'resident') return value;
  return null;
}
