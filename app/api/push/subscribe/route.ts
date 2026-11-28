import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { pushService } from '@/lib/server/services/push.service';
import { z } from 'zod';

const bodySchema = z.object({
  token: z.string().min(10).max(4096),
  platform: z.string().max(200).optional(),
});

const ALL_ROLES = { roles: ['owner', 'staff', 'resident', 'admin'] as const };

// Register this device's FCM token for the signed-in user (any role).
export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        let body;
        try {
          body = bodySchema.parse(await req.json());
        } catch {
          throw new AppError(400, 'Invalid push token');
        }
        await pushService.saveToken(ctx.auth.uid, body.token, body.platform);
        return NextResponse.json({ ok: true });
      },
      { key: 'uid', maxRequests: 20, windowSeconds: 60, bucket: 'push-subscribe' }
    ),
    { roles: [...ALL_ROLES.roles] }
  )
);

// Remove this device's token (user turned notifications off).
export const DELETE = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        const token = req.nextUrl.searchParams.get('token');
        if (token) await pushService.removeToken(ctx.auth.uid, token);
        return NextResponse.json({ ok: true });
      },
      { key: 'uid', maxRequests: 20, windowSeconds: 60, bucket: 'push-unsubscribe' }
    ),
    { roles: [...ALL_ROLES.roles] }
  )
);
