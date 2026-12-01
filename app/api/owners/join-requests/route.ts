import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { joinRequestsService } from '@/lib/server/services/joinRequests.service';
import { STAFF_PERMISSIONS } from '@/lib/constants/permissions';

// Join requests are resident data (name + phone) and lead to creating a stay:
// owners, or staff who may manage residents.
const ACCESS = {
  roles: ['owner', 'staff'] as Array<'owner' | 'staff'>,
  permission: STAFF_PERMISSIONS.MANAGE_TENANTS,
};

// GET ?status=pending|open|closed|all  (default: open = pending + accepted)
export const GET = withErrorHandler(
  withAuth(
    async (req: NextRequest, ctx: { auth: AuthContext }) => {
      const ownerId = ctx.auth.ownerId || ctx.auth.uid;
      const raw = req.nextUrl.searchParams.get('status');
      const filter = raw === 'pending' || raw === 'closed' || raw === 'all' ? raw : 'open';
      const requests = await joinRequestsService.listForOwner(ownerId, filter);
      return NextResponse.json({ requests });
    },
    ACCESS
  )
);

const actionSchema = z.object({
  requestId: z.string().min(1).max(300),
  // 'approved' / 'declined' kept for older clients.
  action: z.enum(['accept', 'decline', 'approved', 'declined']),
  reason: z.string().max(200).optional(),
});

// Accept (opens the conversation — no bed yet) or decline a request.
export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        const ownerId = ctx.auth.ownerId || ctx.auth.uid;
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          throw new AppError(400, 'Invalid JSON body');
        }
        const parsed = actionSchema.safeParse(raw);
        if (!parsed.success) throw new AppError(400, 'requestId and a valid action are required');
        const { requestId, action, reason } = parsed.data;

        if (action === 'accept' || action === 'approved') {
          await joinRequestsService.accept(ownerId, requestId, ctx.auth.uid);
        } else {
          await joinRequestsService.decline(ownerId, requestId, ctx.auth.uid, reason);
        }
        return NextResponse.json({ success: true });
      },
      { tier: 'standard', key: 'uid' }
    ),
    ACCESS
  )
);
