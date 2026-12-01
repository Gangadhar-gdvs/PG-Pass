import { LayoutGrid, Building2, Users, CreditCard, Bug, MessageSquare, ShieldCheck } from 'lucide-react';
import { ADMIN_PERMISSIONS, type AdminPermission } from '@/lib/constants/permissions';
import type { AdminMe, AdminNavDef, AdminSection } from './adminTypes';

/** Every console page, in nav order, with the permission that opens it. */
const NAV_PAGES: Array<Omit<AdminNavDef, 'count' | 'countTone'> & { permission?: AdminPermission; superOnly?: boolean }> = [
  { id: 'overview', path: '/', label: 'Dashboard', short: 'Dashboard', icon: LayoutGrid, permission: ADMIN_PERMISSIONS.PLATFORM_VIEW },
  { id: 'pgs', path: '/pgs', label: 'PG Directory', short: 'PGs', icon: Building2, permission: ADMIN_PERMISSIONS.PLATFORM_VIEW },
  { id: 'residents', path: '/residents', label: 'Residents', short: 'Residents', icon: Users, permission: ADMIN_PERMISSIONS.PLATFORM_VIEW },
  { id: 'upgrades', path: '/upgrades', label: 'Upgrade Requests', short: 'Upgrades', icon: CreditCard, permission: ADMIN_PERMISSIONS.SUBSCRIPTIONS_MANAGE },
  { id: 'logs', path: '/logs', label: 'System Logs', short: 'Logs', icon: Bug, permission: ADMIN_PERMISSIONS.LOGS_VIEW },
  { id: 'support', path: '/support', label: 'Owner Support', short: 'Support', icon: MessageSquare, permission: ADMIN_PERMISSIONS.SUPPORT_MANAGE },
  { id: 'admins', path: '/admins', label: 'Admins', short: 'Admins', icon: ShieldCheck, superOnly: true },
];

const COUNT_TONE: Partial<Record<AdminSection, 'brand' | 'danger'>> = { upgrades: 'brand', logs: 'danger' };

/** The nav items an admin may open (super sees all), in nav order. */
export function adminNavFor(me: AdminMe | null, counts: Partial<Record<AdminSection, number>> = {}): AdminNavDef[] {
  const isSuper = me?.adminRole === 'super';
  return NAV_PAGES.filter((p) =>
    p.superOnly ? isSuper : isSuper || (!!p.permission && !!me?.permissions.includes(p.permission))
  ).map((p) => {
    const count = counts[p.id];
    return {
      id: p.id,
      path: p.path,
      label: p.label,
      short: p.short,
      icon: p.icon,
      count: count && count > 0 ? count : undefined,
      countTone: COUNT_TONE[p.id],
    };
  });
}
