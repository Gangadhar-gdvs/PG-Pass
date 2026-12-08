import type { LucideIcon } from 'lucide-react';
import type {
  SuperAdminPgOverview,
  SuperAdminPlatformOverview,
} from '@/lib/server/services/adminOverview.service';

export type {
  SuperAdminPgOverview,
  AdminPgDetail,
  AdminPgBed,
  AdminPgResident,
  AdminStaffSummary,
} from '@/lib/server/services/adminOverview.service';
export type {
  AdminResidentRow,
  AdminResidentsPage,
  AdminResidentStatusFilter,
} from '@/lib/server/services/adminResidents.service';

/** A system/error log row returned by /api/admin/logs. */
export interface SystemLog {
  id: string;
  level: string;
  source?: string;
  code?: string;
  route?: string;
  message?: string;
  createdAt?: string | number;
  requestId?: string;
  details?: unknown;
  stack?: string;
  userAgent?: string;
  /** Times this error was reported in its hour (browser errors are folded). */
  count?: number;
}

/** One admin console page (a real route under /admin). */
export type AdminSection =
  | 'overview'
  | 'pgs'
  | 'residents'
  | 'upgrades'
  | 'logs'
  | 'support'
  | 'admins';

/** /api/admin/overview response (one page of PGs + platform totals). */
export type PlatformStats = SuperAdminPlatformOverview & { nextCursor?: string | null };

/** The signed-in admin's own tier + permissions (/api/admin/me). */
export interface AdminMe {
  adminRole?: 'super' | 'staff';
  permissions: string[];
}

/** One console section, as shown in the desktop sidebar and the mobile bottom nav. */
export interface AdminNavDef {
  id: AdminSection;
  /** Path relative to the console root ('/', '/pgs', …) — pass through `adminHref`. */
  path: string;
  /** Sidebar label (md+). */
  label: string;
  /** Bottom-nav label (phones). */
  short: string;
  icon: LucideIcon;
  count?: number;
  countTone?: 'brand' | 'danger';
}

/** Pastel fill per bed status for the occupancy matrix (+ legend). */
export const BED_STATUS_STYLE: Record<string, { cls: string; dot: string; label: string }> = {
  paid: { cls: 'bg-success-bg text-success-ink ring-success-line', dot: 'bg-success', label: 'Paid' },
  pending: { cls: 'bg-warning-bg text-warning-ink ring-warning-line', dot: 'bg-warning', label: 'Pending' },
  verify: { cls: 'bg-brand-100 text-brand-700 ring-brand-200', dot: 'bg-brand', label: 'Verifying' },
  occupied: { cls: 'bg-info-bg text-info-ink ring-info-line', dot: 'bg-info', label: 'Occupied' },
  guest: { cls: 'bg-brand-50 text-brand-600 ring-brand-100', dot: 'bg-brand-300', label: 'Guest' },
  maintenance: { cls: 'bg-danger-bg text-danger-ink ring-danger-line', dot: 'bg-danger', label: 'Maintenance' },
  vacant: { cls: 'bg-lilac-2 text-faint ring-line', dot: 'bg-line-strong', label: 'Vacant' },
};

export const fmtCount = (n?: number) => (n || 0).toLocaleString('en-IN');

/** PG display name; onboarding-incomplete owners have no PG name yet. */
export const pgTitle = (pg: { owner: { pgName?: string } }) => pg.owner.pgName?.trim() || 'Setup pending';

/** Directory status for a PG: suspended wins over setup-pending. */
export type PgDirectoryStatus = 'active' | 'setup' | 'suspended';
export function pgStatusOf(pg: Pick<SuperAdminPgOverview, 'setupPending'> & { owner: { accountStatus?: string } }): PgDirectoryStatus {
  if (pg.owner.accountStatus === 'suspended') return 'suspended';
  if (pg.setupPending) return 'setup';
  return 'active';
}
