import 'server-only';
import { cookies, headers } from 'next/headers';
import { adminAuth } from '../firebase-admin';
import {
  AuthPanel,
  PANEL_SLOTS,
  PanelSlot,
  getPanelCookieNames,
  parsePanelSlot,
} from '@/lib/constants/limits';
import { isSessionCurrent } from './sessionRegistry';
import { getAdminEntitlements } from './entitlements';
import { AdminRole, AdminPermission } from '@/lib/constants/permissions';

export interface ServerUser {
  uid: string;
  slot: PanelSlot;
  role: 'owner' | 'staff' | 'admin' | 'tenant' | 'resident';
  ownerId?: string;
  email?: string;
  phoneNumber?: string;
  adminRole?: AdminRole;
  adminPermissions?: AdminPermission[];
}

/**
 * Resolve the signed-in user for a specific panel (`owner`, `resident`, or
 * `admin`) from its httpOnly session cookie inside a Server Component / layout
 * / route (anything with access to `next/headers`).
 *
 * When `x-pgpass-slot` is forwarded by `proxy.ts` or client RSC fetch, ONLY that
 * slot is read — keeping multiple accounts in the same panel & browser isolated.
 */
export async function getServerUser(panel: AuthPanel = 'owner'): Promise<ServerUser | null> {
  const store = await cookies();
  const hdrs = await headers();
  const requestedSlot = parsePanelSlot(hdrs.get('x-pgpass-slot'));
  const candidateSlots: PanelSlot[] =
    requestedSlot !== null ? [requestedSlot] : [...PANEL_SLOTS];

  for (const slot of candidateSlots) {
    const cookieNames = getPanelCookieNames(panel, slot);
    const sessionCookie = store.get(cookieNames.session)?.value;
    if (!sessionCookie) continue;

    try {
      const claims = await adminAuth.verifySessionCookie(sessionCookie, false);
      if (claims.suspended === true) continue;

      const isAdmin = claims.admin === true;
      const role: ServerUser['role'] = isAdmin
        ? 'admin'
        : ((claims.role as ServerUser['role']) || 'owner');
      const ownerId = isAdmin
        ? undefined
        : role === 'owner'
          ? claims.uid
          : (claims.ownerId as string | undefined);

      // Single-active-session: a page load from a device whose session was taken
      // over on another device is treated as signed-out (callers redirect).
      if (!isAdmin) {
        const sid = store.get(cookieNames.sid)?.value;
        const current = await isSessionCurrent(role, claims.uid, sid);
        if (!current) continue;
      }

      // Admin tier + permissions (for server-gating the admin console nav/pages).
      let adminRole: AdminRole | undefined;
      let adminPermissions: AdminPermission[] | undefined;
      if (isAdmin) {
        const ent = await getAdminEntitlements(claims.uid);
        if (ent.accountStatus !== 'active') continue;
        adminRole = ent.role;
        adminPermissions = ent.permissions;
      }

      return {
        uid: claims.uid,
        slot,
        role,
        ownerId,
        email: claims.email,
        phoneNumber: claims.phone_number,
        adminRole,
        adminPermissions,
      };
    } catch {
      // Try next slot only when no explicit slot was requested.
    }
  }

  return null;
}
