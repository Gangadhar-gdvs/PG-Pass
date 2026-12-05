import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { residentsService } from '@/lib/server/services/residents.service';

/**
 * Link a PG stay to the signed-in resident account. The resident proves the
 * stay is theirs with the pass their PG sent (link or token) + the 4-digit PIN
 * — the same proof the pass page uses, with its lockout. Only after this does
 * the account see that stay (each stay is linked on its own; never by phone).
 */
const linkSchema = z.object({
  // Accept the token itself or the whole pass link (…/t/<token>).
  pass: z.string().trim().min(10, 'Paste the pass link your PG sent you').max(300),
  pin: z.string().trim().regex(/^\d{4}$/, 'Enter the 4-digit PIN'),
});

function tokenFromPass(pass: string): string {
  const m = pass.match(/\/(?:t|portal)\/([A-Za-z0-9_-]+)/);
  return (m ? m[1] : pass).trim();
}

export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          throw new AppError(400, 'Invalid JSON body');
        }
        const parsed = linkSchema.safeParse(body);
        if (!parsed.success) {
          throw new AppError(400, parsed.error.issues[0]?.message || 'Please check the pass link and PIN');
        }
        const result = await residentsService.linkWithPass(
          ctx.auth.uid,
          tokenFromPass(parsed.data.pass),
          parsed.data.pin
        );
        return NextResponse.json({ success: true, tenantId: result.tenantId });
      },
      // Firestore-backed (cross-instance) limit on top of the per-pass PIN lockout.
      { tier: 'sensitive', key: 'uid', maxRequests: 10, windowSeconds: 600 }
    ),
    { roles: ['resident'] }
  )
);
