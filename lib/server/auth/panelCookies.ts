import 'server-only';
import {
  AuthPanel,
  PANEL_SLOTS,
  PANEL_SLOT_QUERY_PARAM,
  PanelSlot,
  getPanelCookieNames,
  panelForRole,
  parseAuthPanel,
  parsePanelSlot,
} from '@/lib/constants/limits';

const ALL_PANELS: AuthPanel[] = ['owner', 'resident', 'admin'];

export interface CookieStoreLike {
  get(name: string): { value: string } | undefined;
}

export function inferPanelFromReferer(referer: string | null | undefined): AuthPanel | null {
  if (!referer) return null;
  try {
    const pathname = new URL(referer).pathname;
    if (pathname === '/admin' || pathname.startsWith('/admin/')) return 'admin';
    if (pathname === '/resident' || pathname.startsWith('/resident/')) return 'resident';
    if (pathname) return 'owner';
  } catch {
    if (referer.includes('/admin')) return 'admin';
    if (referer.includes('/resident')) return 'resident';
  }
  return null;
}

export function inferSlotFromReferer(referer: string | null | undefined): PanelSlot | null {
  if (!referer) return null;
  try {
    return parsePanelSlot(new URL(referer).searchParams.get(PANEL_SLOT_QUERY_PARAM));
  } catch {
    return null;
  }
}

export function resolveRequestedSlot(options: {
  headerSlot?: string | null;
  querySlot?: string | null;
  referer?: string | null;
}): PanelSlot | null {
  return (
    parsePanelSlot(options.headerSlot) ??
    parsePanelSlot(options.querySlot) ??
    inferSlotFromReferer(options.referer)
  );
}

/** List every account slot (`0..3`) that currently holds a cookie for `panel`. */
export function listPresentSlots(cookies: CookieStoreLike, panel: AuthPanel): PanelSlot[] {
  const present: PanelSlot[] = [];
  for (const slot of PANEL_SLOTS) {
    if (cookies.get(getPanelCookieNames(panel, slot).session)?.value) {
      present.push(slot);
    }
  }
  return present;
}

/**
 * Determine the priority order of panels whose cookies should be checked for a
 * request.
 */
export function resolvePanelOrder(options: {
  roles?: string[];
  headerPanel?: string | null;
  referer?: string | null;
}): AuthPanel[] {
  const explicit = parseAuthPanel(options.headerPanel) ?? inferPanelFromReferer(options.referer);
  const roles = options.roles;

  if (roles && roles.length > 0) {
    const panelsForRoles = new Set<AuthPanel>(roles.map((r) => panelForRole(r)));

    if (panelsForRoles.size === 1) {
      const only = Array.from(panelsForRoles)[0];
      return [only, ...ALL_PANELS.filter((p) => p !== only)];
    }

    if (explicit && panelsForRoles.has(explicit)) {
      return [explicit, ...ALL_PANELS.filter((p) => p !== explicit)];
    }

    const firstRolePanel = panelForRole(roles[0]);
    return [firstRolePanel, ...ALL_PANELS.filter((p) => p !== firstRolePanel)];
  }

  if (explicit) {
    return [explicit, ...ALL_PANELS.filter((p) => p !== explicit)];
  }

  return ['owner', 'resident', 'admin'];
}

export interface PickedPanelCookies {
  panel: AuthPanel;
  slot: PanelSlot;
  sessionCookie: string;
  sidCookie?: string;
}

/**
 * Pick the active session cookie across `(panel, slot)`.
 *
 * When `requestedSlot` is explicitly provided AND `strictSlotOnPanel` matches a
 * panel whose cookie for that slot is missing/logged out, we stop cleanly and
 * return `null` rather than falling back to another account in the same panel
 * (preventing Account B's logged-out tab from leaking Account A's session).
 */
export function pickSessionCookie(
  cookies: CookieStoreLike,
  panelOrder: AuthPanel[],
  options?: {
    requestedSlot?: PanelSlot | null;
    strictSlotOnPanel?: AuthPanel | null;
  }
): PickedPanelCookies | null {
  const requestedSlot = options?.requestedSlot ?? null;
  const strictPanel = options?.strictSlotOnPanel ?? null;

  for (let i = 0; i < panelOrder.length; i++) {
    const panel = panelOrder[i];
    if (requestedSlot !== null && (i === 0 || panel === strictPanel)) {
      const names = getPanelCookieNames(panel, requestedSlot);
      const sessionCookie = cookies.get(names.session)?.value;
      if (sessionCookie) {
        return {
          panel,
          slot: requestedSlot,
          sessionCookie,
          sidCookie: cookies.get(names.sid)?.value,
        };
      }
      if (strictPanel && panel === strictPanel) {
        return null;
      }
    }

    for (const slot of PANEL_SLOTS) {
      if (requestedSlot !== null && slot === requestedSlot && i === 0) continue;
      if (requestedSlot !== null && strictPanel === panel) continue;
      const names = getPanelCookieNames(panel, slot);
      const sessionCookie = cookies.get(names.session)?.value;
      if (sessionCookie) {
        return {
          panel,
          slot,
          sessionCookie,
          sidCookie: cookies.get(names.sid)?.value,
        };
      }
    }
  }
  return null;
}

/** Resolve which panel's session a logout (`DELETE /api/auth/session`) applies to. */
export function resolvePanelForLogout(options: {
  queryPanel?: string | null;
  headerPanel?: string | null;
  referer?: string | null;
}): AuthPanel {
  return (
    parseAuthPanel(options.queryPanel) ??
    parseAuthPanel(options.headerPanel) ??
    inferPanelFromReferer(options.referer) ??
    'owner'
  );
}

/** Resolve which account slot a logout (`DELETE /api/auth/session`) applies to. */
export function resolveSlotForLogout(options: {
  querySlot?: string | null;
  headerSlot?: string | null;
  referer?: string | null;
}): PanelSlot {
  return (
    parsePanelSlot(options.querySlot) ??
    parsePanelSlot(options.headerSlot) ??
    inferSlotFromReferer(options.referer) ??
    0
  );
}
