import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { joinRequestsService } from '@/lib/server/services/joinRequests.service';

// The signed-in resident's own join requests (status, PG, owner contact once
// accepted, confirmed room once completed).
export const GET = withErrorHandler(
  withAuth(
    async (_req: NextRequest, ctx: { auth: AuthContext }) => {
      const requests = await joinRequestsService.listForResident(ctx.auth.uid);
      const res = NextResponse.json({ requests });
      res.headers.set('Cache-Control', 'private, no-store');
      return res;
    },
    { roles: ['resident'] }
  )
);
