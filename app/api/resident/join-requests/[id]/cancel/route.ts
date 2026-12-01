import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { joinRequestsService } from '@/lib/server/services/joinRequests.service';

// Resident withdraws their own open request.
export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (_req: NextRequest, ctx: { auth: AuthContext; params: Promise<{ id: string }> }) => {
        const { id } = await ctx.params;
        await joinRequestsService.cancel(ctx.auth.uid, id);
        return NextResponse.json({ success: true });
      },
      { tier: 'standard', key: 'uid' }
    ),
    { roles: ['resident'] }
  )
);
