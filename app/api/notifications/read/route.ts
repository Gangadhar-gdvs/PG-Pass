import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { userNotificationsService } from '@/lib/server/services/userNotifications.service';
import { z } from 'zod';

const bodySchema = z.object({
  id: z.string().min(1).max(200).optional(),
  all: z.boolean().optional(),
});

// Mark one notification (by id) or all of the user's notifications as read.
// Scoped to the signed-in uid — markRead/markAllRead verify ownership.
export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        let body;
        try {
          body = bodySchema.parse(await req.json());
        } catch {
          throw new AppError(400, 'Invalid request');
        }
        if (body.all) {
          await userNotificationsService.markAllRead(ctx.auth.uid);
        } else if (body.id) {
          await userNotificationsService.markRead(ctx.auth.uid, body.id);
        } else {
          throw new AppError(400, 'Provide an id or set all:true');
        }
        return NextResponse.json({ ok: true });
      },
      { key: 'uid', maxRequests: 120, windowSeconds: 60, bucket: 'notif-read' }
    ),
    { roles: ['owner', 'staff', 'resident', 'tenant', 'admin'] }
  )
);
