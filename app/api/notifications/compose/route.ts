import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { userNotificationsService } from '@/lib/server/services/userNotifications.service';
import { residentsService } from '@/lib/server/services/residents.service';
import { tenantsService } from '@/lib/server/services/tenants.service';
import { pushService } from '@/lib/server/services/push.service';
import { residentEmailService } from '@/lib/server/services/residentEmail.service';
import { adminDb } from '@/lib/server/firebase-admin';
import { z } from 'zod';

const bodySchema = z.object({
  // Tenant ids belonging to the owner's PG. We resolve each to a resident uid.
  tenantIds: z.array(z.string().min(1).max(200)).min(1).max(100),
  title: z.string().min(2).max(120),
  body: z.string().min(2).max(2000),
});

/**
 * Owner composes a custom notification to chosen residents of their PG. Each
 * target tenant is verified to belong to this owner before anything is sent, so
 * an owner can never notify residents outside their PG (or who have moved out).
 * Residents whose stay isn't linked to an app account get the email only and
 * are reported as skipped for in-app/push.
 */
export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest, ctx: { auth: AuthContext }) => {
        let parsed;
        try {
          parsed = bodySchema.parse(await req.json());
        } catch {
          throw new AppError(400, 'Invalid request');
        }
        const ownerId = ctx.auth.ownerId || ctx.auth.uid;

        // Load ALL the owner's active tenants (paginated past the 100 cap) so
        // large PGs work; verify every target belongs to them before sending.
        const tenants = await tenantsService.listAllActiveTenants(ownerId);
        const byId = new Map(tenants.map((t) => [t.id, t]));

        // Verify ownership of EVERY target up front — refuse the whole request on
        // any mismatch (no partial cross-PG sends), before doing any work.
        const targets = parsed.tenantIds.map((id) => byId.get(id));
        if (targets.some((t) => !t || t.ownerId !== ownerId)) {
          throw new AppError(403, 'One or more residents are not part of your PG');
        }

        const pgName =
          ((await adminDb.collection('owners').doc(ownerId).get()).data()?.pgName as string)?.trim() ||
          'Your PG';

        let sent = 0;
        let skipped = 0;
        // Fan out concurrently (bounded by the ≤100 schema cap) to avoid a serial
        // per-recipient latency pile-up that could time the request out.
        await Promise.allSettled(
          (targets as NonNullable<(typeof targets)[number]>[]).map(async (tenant) => {
            const uid = await residentsService.uidForTenant(tenant);
            // Email reaches residents who never installed the app, too.
            await residentEmailService.notice({
              ownerId,
              tenantEmail: tenant.email,
              tenantPhone: tenant.phone,
              residentUid: tenant.residentUid,
              pgName,
              title: parsed.title,
              body: parsed.body,
            });
            if (!uid) {
              skipped++;
              return;
            }
            await userNotificationsService.createForUser(uid, 'resident', {
              type: 'custom',
              title: parsed.title,
              body: parsed.body,
              url: `/resident/tenancy/${tenant.id}`,
              ownerId,
            });
            await pushService
              .sendToUser(uid, {
                title: parsed.title,
                body: parsed.body,
                url: `/resident/tenancy/${tenant.id}`,
              })
              .catch(() => {});
            sent++;
          })
        );

        return NextResponse.json({ sent, skipped });
      },
      { key: 'uid', maxRequests: 20, windowSeconds: 60, bucket: 'notif-compose' }
    ),
    { roles: ['owner'] }
  )
);
