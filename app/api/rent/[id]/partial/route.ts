import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler, AppError } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { rentService } from '@/lib/server/services/rent.service';
import { STAFF_PERMISSIONS } from '@/lib/constants/permissions';

// Owner/staff records a partial or advance payment toward a rent record.
// When the accumulated amount covers the due amount, the record is marked paid
// and a receipt number is assigned (handled in the service transaction).
export const POST = withErrorHandler(
  withAuth(
    withRateLimit(
      async (
        req: NextRequest,
        ctx: { auth: AuthContext; params: Promise<{ id: string }> }
      ) => {
        const { id: recordId } = await ctx.params;
        const ownerId = ctx.auth.ownerId || ctx.auth.uid;

        let body: { amountRupees?: number; amountPaise?: number; paymentReference?: string };
        try {
          body = await req.json();
        } catch {
          throw new AppError(400, 'Invalid JSON body');
        }

        // Money is integer paise (AGENTS §6). Validate the TYPE too: a string
        // "500" used to concatenate in the service (5000 + "500" → "5000500")
        // and mark the bill fully paid; fractions were stored as-is.
        const amountPaise =
          typeof body.amountPaise === 'number'
            ? body.amountPaise
            : typeof body.amountRupees === 'number' && Number.isFinite(body.amountRupees)
              ? Math.round(body.amountRupees * 100)
              : undefined;

        if (amountPaise === undefined || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
          throw new AppError(400, 'A positive payment amount is required');
        }
        if (body.paymentReference !== undefined && typeof body.paymentReference !== 'string') {
          throw new AppError(400, 'Invalid payment reference');
        }

        const record = await rentService.recordPartialPayment(
          ownerId,
          recordId,
          ctx.auth.uid,
          { amountPaise, paymentReference: body.paymentReference }
        );

        return NextResponse.json({ success: true, record });
      },
      { tier: 'standard', key: 'uid' }
    ),
    { roles: ['owner', 'staff'], permission: STAFF_PERMISSIONS.COLLECT_RENT }
  )
);
