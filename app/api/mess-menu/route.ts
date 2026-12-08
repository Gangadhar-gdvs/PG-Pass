import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { messMenuService } from '@/lib/server/services/messMenu.service';

const propertyOf = (req: NextRequest, ownerId: string) => {
  const p = req.nextUrl.searchParams.get('propertyId');
  return p && /^[A-Za-z0-9_-]{1,128}$/.test(p) ? p : ownerId;
};

/** The PG's weekly mess menu (owner + staff read). */
export const GET = withErrorHandler(
  withAuth(
    async (req: NextRequest, ctx: { auth: AuthContext }) => {
      const ownerId = ctx.auth.ownerId || ctx.auth.uid;
      return NextResponse.json(await messMenuService.get(ownerId, propertyOf(req, ownerId)));
    },
    { roles: ['owner', 'staff'] }
  )
);

const bodySchema = z.object({ days: z.record(z.string(), z.record(z.string(), z.string().max(500))), note: z.string().max(300).optional() });

/** Save the weekly menu (owner only, like notices). */
export const PUT = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        const ownerId = ctx.auth.ownerId || ctx.auth.uid;
        const parsed = bodySchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) throw new AppError(400, 'Invalid menu');
        return NextResponse.json(await messMenuService.save(ownerId, propertyOf(req, ownerId), parsed.data, ctx.auth.uid));
      },
      { tier: 'standard', key: 'uid', maxRequests: 30, windowSeconds: 60 }
    ),
    { roles: ['owner'] }
  )
);
