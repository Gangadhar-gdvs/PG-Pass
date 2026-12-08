import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { residentsService } from '@/lib/server/services/residents.service';
import { houseRulesService } from '@/lib/server/services/houseRules.service';

type Ctx = { auth: AuthContext; params: Promise<{ tenantId: string }> };

/** The PG's house rules for this stay + whether this stay accepted the current version. */
export const GET = withErrorHandler(
  withAuth(
    async (_req: NextRequest, ctx: Ctx) => {
      const { tenantId } = await ctx.params;
      const tenant = await residentsService.assertOwnTenant(ctx.auth.uid, tenantId);
      return NextResponse.json({ rules: await houseRulesService.forStay(tenant) });
    },
    { roles: ['resident', 'tenant'] }
  )
);

/** Accept the current version. */
export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: Ctx) => {
        const { tenantId } = await ctx.params;
        await residentsService.assertOwnTenant(ctx.auth.uid, tenantId);
        const parsed = z.object({ version: z.number().int().min(1) }).safeParse(await req.json().catch(() => null));
        if (!parsed.success) throw new AppError(400, 'Invalid request');
        return NextResponse.json({ accepted: await houseRulesService.acceptForStay(tenantId, parsed.data.version, 'resident_app') });
      },
      { tier: 'standard', key: 'uid', maxRequests: 20, windowSeconds: 60 }
    ),
    { roles: ['resident', 'tenant'] }
  )
);
