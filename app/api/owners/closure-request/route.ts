import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { accountDeletionService } from '@/lib/server/services/accountDeletion.service';

const bodySchema = z.object({ reason: z.string().trim().min(3, 'Tell us briefly why').max(500) });

/** Owner asks the admin to close their PG account (reviewed by an admin). */
export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        const parsed = bodySchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid request');
        return NextResponse.json(await accountDeletionService.requestOwnerClosure(ctx.auth.uid, parsed.data.reason));
      },
      { tier: 'sensitive', key: 'uid', maxRequests: 5, windowSeconds: 300 }
    ),
    { roles: ['owner'] }
  )
);

/** Withdraw the request before the admin acts. */
export const DELETE = withErrorHandler(
  withAuth(
    withRateLimit(
      async (_req: NextRequest, ctx: { auth: AuthContext }) => {
        await accountDeletionService.withdrawOwnerClosure(ctx.auth.uid);
        return NextResponse.json({ success: true });
      },
      { tier: 'sensitive', key: 'uid', maxRequests: 5, windowSeconds: 300 }
    ),
    { roles: ['owner'] }
  )
);
