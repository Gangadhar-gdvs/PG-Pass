import type { LucideIcon } from 'lucide-react';
import type { SuperAdminPgOverview } from '@/lib/server/services/adminOverview.service';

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
}

export type AdminTab = 'telemetry' | 'upgrades' | 'logs' | 'support' | 'admins';

export interface PlatformStats {
  allPgs: SuperAdminPgOverview[];
  platformTotalPgs: number;
  platformTotalBeds: number;
  platformTotalResidents: number;
  platformTotalVolume: number;
  nextCursor?: string | null;
}

/** One console section, as shown in the desktop pill tabs and the mobile bottom nav. */
export interface AdminTabDef {
  id: AdminTab;
  /** Pill-tab label (md+). */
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
