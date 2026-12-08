import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { accountDeletionService } from '@/lib/server/services/accountDeletion.service';

const bodySchema = z.object({
  // Typed confirmation so a mis-tap can never delete an account.
  confirm: z.literal('DELETE'),
  reason: z.string().trim().max(300).optional(),
});

/** DPDP: a resident deletes their own app account (soft, restorable 30 days). */
export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        const parsed = bodySchema.safeParse(await req.json().catch(() => null));
        if (!parsed.success) throw new AppError(400, 'Type DELETE to confirm.');
        const res = await accountDeletionService.deleteResidentAccount(ctx.auth.uid, parsed.data.reason);
        return NextResponse.json({ success: true, ...res });
      },
      { tier: 'sensitive', key: 'uid', maxRequests: 5, windowSeconds: 300 }
    ),
    { roles: ['resident', 'tenant'] }
  )
);
