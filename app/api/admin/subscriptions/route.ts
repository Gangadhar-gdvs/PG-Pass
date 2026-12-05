import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { subscriptionsService } from '@/lib/server/services/subscriptions.service';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';

export const GET = withErrorHandler(
  withAuth(
    async () => {
      const requests = await subscriptionsService.listForAdmin();
      return NextResponse.json({ requests });
    },
    { roles: ['admin'], adminPermission: ADMIN_PERMISSIONS.SUBSCRIPTIONS_MANAGE }
  )
);

export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        let body: { requestId?: string; action?: 'approve' | 'reject'; reason?: string };
        try {
          body = await req.json();
        } catch {
          throw new AppError(400, 'Invalid JSON body');
        }

        if (!body.requestId) throw new AppError(400, 'requestId is required');

        if (body.action === 'approve') {
          await subscriptionsService.approveUpgrade(body.requestId, ctx.auth.uid);
          return NextResponse.json({ success: true, message: 'Plan upgrade approved' });
        }

        if (body.action === 'reject') {
          await subscriptionsService.rejectUpgrade(body.requestId, ctx.auth.uid, String(body.reason || ''));
          return NextResponse.json({ success: true, message: 'Upgrade request rejected' });
        }

        throw new AppError(400, 'Invalid action');
      },
      { tier: 'standard', key: 'uid' }
    ),
    { roles: ['admin'], adminPermission: ADMIN_PERMISSIONS.SUBSCRIPTIONS_MANAGE }
  )
);
