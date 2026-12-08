import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { joinRequestsService } from '@/lib/server/services/joinRequests.service';
import { isValidIsoDate } from '@/lib/utilitySplit';

const joinSchema = z.object({
  message: z.string().max(300).optional(),
  preferredSharing: z.enum(['1', '2', '3', '4', '5', '6']).optional(),
  preferredMoveIn: z.string().refine(isValidIsoDate, 'Pick a valid move-in date').optional(),
  acceptedRulesVersion: z.number().int().min(1).optional(),
});

// A logged-in resident asks to join a listed PG. Nothing is allocated: the
// owner accepts → they talk in the request thread → the owner confirms a room.
export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext; params: Promise<{ propertyId: string }> }) => {
        const { propertyId } = await ctx.params;
        let raw: unknown = {};
        try {
          raw = await req.json();
        } catch {
          /* body optional */
        }
        const parsed = joinSchema.safeParse(raw ?? {});
        if (!parsed.success) throw new AppError(400, parsed.error.issues[0]?.message || 'Please check your request');

        const result = await joinRequestsService.request({
          propertyId,
          residentUid: ctx.auth.uid,
          ...parsed.data,
        });
        return NextResponse.json({ success: true, request: result }, { status: 201 });
      },
      { tier: 'standard', key: 'uid', maxRequests: 10, windowSeconds: 60 }
    ),
    { roles: ['resident'] }
  )
);
