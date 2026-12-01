import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { getPgAdminDetail } from '@/lib/server/services/adminOverview.service';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';

// GET /api/admin/pg-detail?ownerId=... — one PG's full detail for the admin
// PG page (beds, residents + this month's rent state, staff, history counts).
// `owner: null` in the response means no such PG.
export const GET = withErrorHandler(
  withAuth(
    async (req: NextRequest, ctx: { auth: AuthContext }) => {
      const ownerId = req.nextUrl.searchParams.get('ownerId')?.trim();
      if (!ownerId || ownerId.length > 128 || ownerId.includes('/')) {
        throw new AppError(400, 'ownerId is required');
      }
      const detail = await getPgAdminDetail(ownerId);
      // Pass tokens (re-share a resident's /t link) only for admins who may manage
      // PGs — a view-only / support admin gets the page without them.
      const canManage =
        ctx.auth.adminRole === 'super' || !!ctx.auth.adminPermissions?.includes(ADMIN_PERMISSIONS.PG_MANAGE);
      if (!canManage && Array.isArray(detail.residents)) {
        detail.residents = detail.residents.map((r) => ({ ...r, portalToken: null }));
      }
      const res = NextResponse.json(detail);
      res.headers.set('Cache-Control', 'private, no-store');
      return res;
    },
    { roles: ['admin'], adminPermission: ADMIN_PERMISSIONS.PLATFORM_VIEW }
  )
);
