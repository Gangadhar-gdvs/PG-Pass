// Pagination limits
export const PAGE_SIZE_DEFAULT = 25;
export const MAX_LIST_LIMIT = 100;
/**
 * Live (onSnapshot) window for an owner's beds, residents and one month's bills.
 * Must cover the largest plan (Pro: 500 beds) with headroom, and equal
 * `boundedLiveList()` in firestore.rules. A list that fills the window shows a
 * "showing the first N" notice instead of silently dropping rows.
 */
export const LIVE_LIST_LIMIT = 1000;

/**
 * Spark free plan budgets for the nightly jobs (scale audit, 8 Dec 2026). Spark
 * allows 50k reads / 20k writes / 20k deletes per day for the WHOLE app, and has
 * no TTL, managed backups or PITR — so our own jobs must leave most of the
 * quota to real users and finish big workloads over several nights.
 */
export const BACKUP_DAILY_READ_BUDGET = 15_000; // rolling B2 backup
export const BACKUP_PART_DOCS = 2_000; // docs per backup object
export const CLEANUP_DAILY_DELETE_BUDGET = 8_000; // retention cleanup
export const RENTGEN_DAILY_READ_BUDGET = 15_000; // next month's bills (≈2 reads per resident)

// Plan tier limits: maxBeds, maxPhotos, maxStaff
export const PLAN_LIMITS = {
  free: {
    maxBeds: 20,
    maxPhotos: 40,
    maxStaff: 0,
  },
  growth: {
    maxBeds: 100,
    maxPhotos: 500,
    maxStaff: 1,
  },
  pro: {
    maxBeds: 500,
    maxPhotos: 2500,
    maxStaff: 5,
  },
} as const;

export const FREE_MAX_BEDS = 20;
export const FREE_MAX_PHOTOS = 40;
export const FREE_MAX_STAFF = 0;

export const GROWTH_MAX_BEDS = 100;
export const GROWTH_MAX_PHOTOS = 500;
export const GROWTH_MAX_STAFF = 1;

export const PRO_MAX_BEDS = 500;
export const PRO_MAX_PHOTOS = 2500;
export const PRO_MAX_STAFF = 5;

// Media & file upload limits
export const PHOTO_TARGET_BYTES = 150_000; // ~150 KB target for client-compressed WebP
export const PHOTO_MAX_BYTES = 5_242_880; // 5 MB hard server cap
export const PHOTO_ALLOWED_TYPES = ['image/webp', 'image/jpeg'] as const;
export const UPLOAD_URL_TTL_SECONDS = 300; // 5 minutes
export const PHOTO_URL_TTL_SECONDS = 300; // 5 minutes
export const PROPERTY_PHOTO_MAX = 30; // max PG gallery photos per property

// Portal & Session limits
export const PORTAL_TOKEN_TTL_DAYS = 90;
export const PORTAL_TOKEN_RETENTION_DAYS = 30;
export const PORTAL_PIN_MAX_ATTEMPTS = 5;
export const PORTAL_PIN_LOCKOUT_MINUTES = 15;
export const SESSION_MAX_AGE_DAYS = 7;
export const SESSION_COOKIE_NAME = '__session';
// Single-active-session (one login per account, Jio/Hotstar style). The
// session-id cookie is matched against `currentSessionId` on the user doc; a
// newer login supersedes older devices.
export const SESSION_ID_COOKIE_NAME = '__pgp_sid';

// Panel-scoped session cookies isolate Admin, Owner/Staff, and Resident logins
// on the same browser so logging in or out in one panel never overwrites or
// signs out the other panels. Owner/Staff keeps the primary `__session` /
// `__pgp_sid` pair.
export const ADMIN_SESSION_COOKIE_NAME = '__pgp_admin_session';
export const ADMIN_SESSION_ID_COOKIE_NAME = '__pgp_admin_sid';
export const RESIDENT_SESSION_COOKIE_NAME = '__pgp_resident_session';
export const RESIDENT_SESSION_ID_COOKIE_NAME = '__pgp_resident_sid';

export type AuthPanel = 'owner' | 'resident' | 'admin';

export const MAX_PANEL_SLOTS = 4;
export const PANEL_SLOTS = [0, 1, 2, 3] as const;
export type PanelSlot = (typeof PANEL_SLOTS)[number];
export const PANEL_SLOT_QUERY_PARAM = 'pgp_u';

export const PANEL_COOKIE_NAMES: Record<AuthPanel, { session: string; sid: string }> = {
  owner: {
    session: SESSION_COOKIE_NAME,
    sid: SESSION_ID_COOKIE_NAME,
  },
  admin: {
    session: ADMIN_SESSION_COOKIE_NAME,
    sid: ADMIN_SESSION_ID_COOKIE_NAME,
  },
  resident: {
    session: RESIDENT_SESSION_COOKIE_NAME,
    sid: RESIDENT_SESSION_ID_COOKIE_NAME,
  },
};

const PANEL_SLOT_PREFIX: Record<AuthPanel, string> = {
  owner: 'o',
  admin: 'a',
  resident: 'r',
};

export function parsePanelSlot(value: string | number | null | undefined): PanelSlot | null {
  if (value === 0 || value === '0') return 0;
  if (value === 1 || value === '1') return 1;
  if (value === 2 || value === '2') return 2;
  if (value === 3 || value === '3') return 3;
  return null;
}

export function getPanelCookieNames(
  panel: AuthPanel,
  slot: PanelSlot = 0
): { session: string; sid: string } {
  if (slot === 0) return PANEL_COOKIE_NAMES[panel];
  const prefix = PANEL_SLOT_PREFIX[panel];
  return {
    session: `__pgp_${prefix}${slot}_session`,
    sid: `__pgp_${prefix}${slot}_sid`,
  };
}

export function getSlotsIndicatorCookieName(panel: AuthPanel): string {
  return `__pgp_slots_${panel}`;
}

export function parseSlotsIndicator(value: string | null | undefined): PanelSlot[] {
  if (!value) return [];
  const seen = new Set<PanelSlot>();
  for (const part of value.split(',')) {
    const slot = parsePanelSlot(part.trim());
    if (slot !== null) seen.add(slot);
  }
  return Array.from(seen).sort((a, b) => a - b);
}

export function encodeSlotsIndicator(slots: Iterable<PanelSlot>): string {
  return Array.from(new Set(slots))
    .sort((a, b) => a - b)
    .join(',');
}

export function parseAuthPanel(value: string | null | undefined): AuthPanel | null {
  if (value === 'owner' || value === 'admin' || value === 'resident') return value;
  return null;
}

export function panelForRole(role: string | null | undefined): AuthPanel {
  if (role === 'admin') return 'admin';
  if (role === 'resident' || role === 'tenant') return 'resident';
  return 'owner';
}

// Idle auto-logout (minutes of inactivity before forced sign-out). Tiered by
// privilege per OWASP/financial norms: tighter for higher-privilege roles.
export const IDLE_TIMEOUT_MINUTES: Record<string, number> = {
  admin: 15,
  owner: 30,
  staff: 30,
  tenant: 60,
  resident: 60,
};
// Warn the user this many seconds before the idle logout fires.
export const IDLE_WARNING_SECONDS = 60;

// Data Retention & Undo limits
export const SOFT_DELETE_UNDO_DAYS = 7;
export const BACKUP_RETENTION_DAYS = 30;
export const RETENTION_TENANT_DAYS = 365;
export const PHOTO_RETENTION_DAYS = 90;
