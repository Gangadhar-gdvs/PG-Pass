import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { verifyPortalSession } from '@/lib/server/security/portalAuth';
import { houseRulesService } from '@/lib/server/services/houseRules.service';

/** A resident accepts the PG's current house rules from their pass page (pass + PIN). */
export const POST = withErrorHandler(
  withRateLimit(
    async (req: NextRequest, ctx: { params: Promise<{ token: string }> }) => {
      const { token } = await ctx.params;
      const parsed = z.object({ pin: z.string().min(4).max(8), version: z.number().int().min(1) }).safeParse(await req.json().catch(() => null));
      if (!parsed.success) throw new AppError(400, 'Invalid request');
      const session = await verifyPortalSession(token, parsed.data.pin);
      const accepted = await houseRulesService.acceptForStay(session.tenantId, parsed.data.version, 'pass');
      const res = NextResponse.json({ accepted });
      res.headers.set('Cache-Control', 'private, no-store');
      return res;
    },
    { tier: 'sensitive', key: 'ip', maxRequests: 30, windowSeconds: 60 }
  )
);
