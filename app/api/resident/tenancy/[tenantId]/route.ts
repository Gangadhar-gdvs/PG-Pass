import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { adminDb } from '@/lib/server/firebase-admin';
import { residentsService } from '@/lib/server/services/residents.service';
import { orderBillsForPortal } from '@/lib/rentEligibility';
import { getCurrentPeriod } from '@/lib/utils';

/**
 * Full history for one of the resident's tenancies: rent records (all periods),
 * deposit ledger, and maintenance tickets. Authorized by the stay's linked
 * account (`residentUid`, via assertOwnTenant) — never by phone.
 */
export const GET = withErrorHandler(
  withAuth(
    async (
      _req: NextRequest,
      ctx: { auth: AuthContext; params: Promise<{ tenantId: string }> }
    ) => {
      const { tenantId } = await ctx.params;
      const tenant = await residentsService.assertOwnTenant(ctx.auth.uid, tenantId);

      const [rentSnap, depositSnap, ticketSnap, staffSnap] = await Promise.all([
        adminDb
          .collection('rent_records')
          .where('tenantId', '==', tenantId)
          .orderBy('period', 'desc')
          .limit(36)
          .get(),
        adminDb
          .collection('deposits')
          .where('ownerId', '==', tenant.ownerId)
          .where('tenantId', '==', tenantId)
          .orderBy('createdAt', 'desc')
          .limit(50)
          .get(),
        adminDb
          .collection('maintenance_tickets')
          .where('ownerId', '==', tenant.ownerId)
          .where('tenantId', '==', tenantId)
          .orderBy('createdAt', 'desc')
          .limit(50)
          .get(),
        // Active staff of this PG — so the resident can rate individual wardens.
        adminDb
          .collection('staff')
          .where('ownerId', '==', tenant.ownerId)
          .limit(25)
          .get(),
      ]);

      interface StaffDoc {
        uid?: string;
        id?: string;
        name?: string;
        accountStatus?: string;
        ratingAgg?: { count?: number; sum?: number };
      }
      const staff = staffSnap.docs
        .map((d) => ({ ...(d.data() as StaffDoc), id: d.id }))
        .filter((s) => s.accountStatus !== 'revoked')
        .map((s) => {
          const count = s.ratingAgg?.count ?? 0;
          const sum = s.ratingAgg?.sum ?? 0;
          return {
            uid: s.uid || s.id,
            name: s.name || 'Staff',
            ratingAvg: count > 0 ? Math.round((sum / count) * 10) / 10 : 0,
            ratingCount: count,
          };
        });

      return NextResponse.json({
        tenant: {
          id: tenant.id,
          name: tenant.name,
          ownerId: tenant.ownerId,
          propertyId: tenant.propertyId || tenant.ownerId,
          bedLabel: tenant.bedLabel,
          roomNumber: tenant.roomNumber,
          moveInDate: tenant.moveInDate,
          securityDepositPaise: tenant.securityDepositPaise,
          depositPaidPaise: tenant.depositPaidPaise,
        },
        staff,
        // Explicit DTOs (AGENTS §5): no confirmedBy/recordedBy uids, no internal
        // line-item tags, no UTR claim internals.
        // rentHistory[0] drives the page's "this month" card — put the bill
        // that matters now first (arrears, else this month; never a pre-bill).
        rentHistory: orderBillsForPortal(rentSnap.docs.map((d) => {
          const r = d.data();
          return {
            id: d.id,
            period: r.period,
            status: r.status,
            amountDuePaise: r.amountDuePaise ?? 0,
            amountPaidPaise: r.amountPaidPaise ?? 0,
            dueDate: r.dueDate,
            paidDate: r.paidDate,
            receiptNumber: r.receiptNumber,
            lineItems: Array.isArray(r.lineItems)
              ? r.lineItems.map((li: { label?: string; amountPaise?: number }) => ({
                  label: li.label,
                  amountPaise: li.amountPaise,
                }))
              : [],
          };
        }), getCurrentPeriod()),
        deposits: depositSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: d.id,
            type: x.type,
            amountPaise: x.amountPaise,
            reason: x.reason,
            refundStatus: x.refundStatus,
            createdAt: x.createdAt ?? null,
          };
        }),
        tickets: ticketSnap.docs.map((d) => {
          const x = d.data();
          return {
            id: d.id,
            category: x.category,
            description: x.description,
            status: x.status,
            resolutionNote: x.resolutionNote,
            createdAt: x.createdAt ?? null,
            updatedAt: x.updatedAt ?? null,
          };
        }),
      });
    },
    { roles: ['resident'] }
  )
);
