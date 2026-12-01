import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { joinRequestsService } from '@/lib/server/services/joinRequests.service';
import { createTenantSchema } from '@/lib/validation';
import { STAFF_PERMISSIONS } from '@/lib/constants/permissions';

// Owner confirms the room agreed with the resident: creates the stay (same
// validation + bed/quota checks as "Add resident") and completes the request
// atomically. The stay is linked to the requesting resident's account.
export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext; params: Promise<{ id: string }> }) => {
        const { id } = await ctx.params;
        const ownerId = ctx.auth.ownerId || ctx.auth.uid;
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          throw new AppError(400, 'Invalid JSON body');
        }
        const parsed = createTenantSchema.safeParse(raw);
        if (!parsed.success) {
          throw new AppError(400, parsed.error.issues[0]?.message || 'Please check the room details');
        }
        const { tenant, portalUrl } = await joinRequestsService.confirmRoom(ownerId, id, parsed.data);
        // Explicit DTO — the raw tenant row carries the pass token hash inputs,
        // phoneLast4 and the linked account id.
        return NextResponse.json(
          {
            tenant: {
              id: tenant.id,
              name: tenant.name,
              phone: tenant.phone,
              roomNumber: tenant.roomNumber,
              bedLabel: tenant.bedLabel,
              moveInDate: tenant.moveInDate,
            },
            portalUrl,
          },
          { status: 201 }
        );
      },
      { tier: 'standard', key: 'uid' }
    ),
    { roles: ['owner', 'staff'], permission: STAFF_PERMISSIONS.MANAGE_TENANTS }
  )
);
