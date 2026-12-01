import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { userNotificationsService } from '@/lib/server/services/userNotifications.service';

// The signed-in user's own notification history + unread count. The uid comes
// from the verified session — never from the client — so there is no way to
// read another user's notifications.
export const GET = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        // `?countOnly=1` — the header bell only needs the badge number: one
        // aggregation read instead of up to 50 document reads per navigation.
        if (req.nextUrl.searchParams.get('countOnly') === '1') {
          const unreadCount = await userNotificationsService.unreadCount(ctx.auth.uid);
          return NextResponse.json({ unreadCount });
        }
        const [notifications, unreadCount] = await Promise.all([
          userNotificationsService.listForUser(ctx.auth.uid, { limit: 50 }),
          userNotificationsService.unreadCount(ctx.auth.uid),
        ]);
        return NextResponse.json({ notifications, unreadCount });
      },
      { key: 'uid', maxRequests: 120, windowSeconds: 60, bucket: 'notif-list' }
    ),
    { roles: ['owner', 'staff', 'resident', 'tenant', 'admin'] }
  )
);
