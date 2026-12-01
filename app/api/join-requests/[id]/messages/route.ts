import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { joinRequestsService, type JoinActor } from '@/lib/server/services/joinRequests.service';
import { getStaffPermissions } from '@/lib/server/auth/entitlements';
import { STAFF_PERMISSIONS } from '@/lib/constants/permissions';

/**
 * The owner ⇄ resident thread on one join request. The SAME route serves both
 * sides; the service authorizes by role: owners/staff only for their own PG's
 * requests (staff need manage_tenants), residents only for their own request.
 */
async function actorFor(auth: AuthContext): Promise<JoinActor> {
  if (auth.role === 'resident' || auth.role === 'tenant') return { kind: 'resident', uid: auth.uid };
  if (auth.role === 'staff') {
    const perms = await getStaffPermissions(auth.uid);
    if (!perms.includes(STAFF_PERMISSIONS.MANAGE_TENANTS)) {
      throw new AppError(403, 'You do not have permission to view join requests', 'PERMISSION_DENIED');
    }
  }
  if (auth.role === 'admin' || !auth.ownerId) throw new AppError(403, 'Not available for this account');
  return { kind: 'owner', ownerId: auth.ownerId, uid: auth.uid };
}

const ROLES: Array<'owner' | 'staff' | 'resident'> = ['owner', 'staff', 'resident'];

export const GET = withErrorHandler(
  withAuth(
    async (_req: NextRequest, ctx: { auth: AuthContext; params: Promise<{ id: string }> }) => {
      const { id } = await ctx.params;
      const thread = await joinRequestsService.listMessages(id, await actorFor(ctx.auth));
      const res = NextResponse.json(thread);
      res.headers.set('Cache-Control', 'private, no-store');
      return res;
    },
    { roles: ROLES }
  )
);

const postSchema = z.object({ text: z.string().trim().min(1, 'Type a message first').max(1000) });

export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext; params: Promise<{ id: string }> }) => {
        const { id } = await ctx.params;
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          throw new AppError(400, 'Invalid JSON body');
        }
        const parsed = postSchema.safeParse(raw);
        if (!parsed.success) throw new AppError(400, parsed.error.issues[0]?.message || 'Invalid message');
        await joinRequestsService.postMessage(id, await actorFor(ctx.auth), parsed.data.text);
        return NextResponse.json({ success: true }, { status: 201 });
      },
      { tier: 'standard', key: 'uid', maxRequests: 30, windowSeconds: 60 }
    ),
    { roles: ROLES }
  )
);
