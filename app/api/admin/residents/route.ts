import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { listAdminResidents } from '@/lib/server/services/adminResidents.service';
import { ADMIN_PERMISSIONS } from '@/lib/constants/permissions';

const querySchema = z.object({
  q: z.string().max(80).optional(),
  status: z.enum(['all', 'current', 'moved_out', 'deleted']).default('all'),
  // A document id (never a path) — `startAfter` would throw a 500 on "/".
  cursor: z.string().max(200).regex(/^[^/]+$/, 'Invalid cursor').optional(),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

/**
 * GET /api/admin/residents?q=&status=&cursor=&pageSize=
 * Platform-wide residents for the admin console. `q` is a name prefix or an
 * exact 10-digit mobile number. Returns an explicit DTO (see the service).
 */
export const GET = withErrorHandler(
  withAuth(
    withRateLimit(
      async (req: NextRequest) => {
        const sp = req.nextUrl.searchParams;
        const parsed = querySchema.safeParse({
          q: sp.get('q') ?? undefined,
          status: sp.get('status') || undefined,
          cursor: sp.get('cursor') || undefined,
          pageSize: sp.get('pageSize') || undefined,
        });
        if (!parsed.success) {
          throw new AppError(400, 'That search could not be run. Please check it and try again.');
        }
        const { q, status, cursor, pageSize } = parsed.data;
        const page = await listAdminResidents({ query: q, status, cursor, pageSize });
        return NextResponse.json(page);
      },
      { tier: 'standard', key: 'uid' }
    ),
    { roles: ['admin'], adminPermission: ADMIN_PERMISSIONS.PLATFORM_VIEW }
  )
);
