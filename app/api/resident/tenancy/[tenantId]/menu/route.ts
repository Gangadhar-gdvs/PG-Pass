import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { residentsService } from '@/lib/server/services/residents.service';
import { messMenuService } from '@/lib/server/services/messMenu.service';

// The weekly mess menu of the PG this stay belongs to (null when none is set).
export const GET = withErrorHandler(
  withAuth(
    async (_req: NextRequest, ctx: { auth: AuthContext; params: Promise<{ tenantId: string }> }) => {
      const { tenantId } = await ctx.params;
      const tenant = await residentsService.assertOwnTenant(ctx.auth.uid, tenantId);
      return NextResponse.json({ menu: await messMenuService.getForStay(tenant) });
    },
    { roles: ['resident', 'tenant'] }
  )
);
