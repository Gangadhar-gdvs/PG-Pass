import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { houseRulesService } from '@/lib/server/services/houseRules.service';

const propertyOf = (req: NextRequest, ownerId: string) => {
  const p = req.nextUrl.searchParams.get('propertyId');
  return p && /^[A-Za-z0-9_-]{1,128}$/.test(p) ? p : ownerId;
};

/** The PG's house rules & timings (defaults until the owner saves). */
export const GET = withErrorHandler(
  withAuth(
    async (req: NextRequest, ctx: { auth: AuthContext }) => {
      const ownerId = ctx.auth.ownerId || ctx.auth.uid;
      return NextResponse.json(await houseRulesService.get(ownerId, propertyOf(req, ownerId)));
    },
    { roles: ['owner', 'staff'] }
  )
);

const bodySchema = z.object({
  selected: z.array(z.string().max(60)).max(100),
  custom: z.array(z.string().max(500)).max(50),
  timings: z.record(z.string(), z.string().max(10)).optional(),
});

/** Save (owner only) — a new version residents are asked to accept. */
export const PUT = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        const ownerId = ctx.auth.ownerId || ctx.auth.uid;
        const parsed = bodySchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) throw new AppError(400, 'Invalid rules');
        return NextResponse.json(await houseRulesService.save(ownerId, propertyOf(req, ownerId), parsed.data, ctx.auth.uid));
      },
      { tier: 'standard', key: 'uid', maxRequests: 20, windowSeconds: 60 }
    ),
    { roles: ['owner'] }
  )
);
