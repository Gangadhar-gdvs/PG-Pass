import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { tenantsService } from '@/lib/server/services/tenants.service';
import { STAFF_PERMISSIONS } from '@/lib/constants/permissions';
import { moveOutTenantSchema } from '@/lib/validation';

export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (
        req: NextRequest,
        ctx: { auth: AuthContext; params: Promise<{ id: string }> }
      ) => {
        const { id } = await ctx.params;
        const ownerId = ctx.auth.ownerId || ctx.auth.uid;

        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          throw new AppError(400, 'Invalid JSON body');
        }

        const parsed = moveOutTenantSchema.safeParse(raw);
        if (!parsed.success) {
          throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid move-out details');
        }

        const result = await tenantsService.moveOutTenant(id, ownerId, parsed.data);

        return NextResponse.json(result);
      },
      { tier: 'standard' }
    ),
    { roles: ['owner', 'staff'], permission: STAFF_PERMISSIONS.MANAGE_TENANTS }
  )
);
