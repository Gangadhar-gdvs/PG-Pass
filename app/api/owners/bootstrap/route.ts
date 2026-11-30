import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { ownersService } from '@/lib/server/services/owners.service';
import { bedsService } from '@/lib/server/services/beds.service';
import { tenantsService } from '@/lib/server/services/tenants.service';
import { rentService } from '@/lib/server/services/rent.service';
import { summaryService } from '@/lib/server/services/summary.service';
import { getCurrentPeriod } from '@/lib/utils';

/**
 * ONE-SHOT dashboard bootstrap. Returns every piece of data the owner home needs
 * for its first paint — profile, beds, active tenants, the current period's rent
 * records, and the whole-PG summary — computed CONCURRENTLY server-side with the
 * already-warm Admin SDK.
 *
 * Why: the client dashboard otherwise waits on a cold Firestore Listen-stream
 * handshake (SDK download → init → auth → open stream) before the FIRST snapshot
 * arrives — ~seconds on mobile, paid even with zero data. Seeding the hooks with
 * this response makes first paint instant; the real-time listeners then reconcile
 * in the background. All data is scoped to the caller's own `ownerId`, so there
 * is no change to the security boundary — this is the same data the client's
 * own-scoped listeners would receive.
 */
export const GET = withErrorHandler(
  withAuth(
    async (req: NextRequest, ctx: { auth: AuthContext }) => {
      const ownerId = ctx.auth.ownerId || ctx.auth.uid;
      const period = req.nextUrl.searchParams.get('period') || getCurrentPeriod();
      const propertyId = req.nextUrl.searchParams.get('propertyId') || undefined;

      const [profile, beds, tenants, rentRecords, summary] = await Promise.all([
        ownersService.getProfile(ownerId),
        bedsService.listBeds(ownerId, 100),
        tenantsService.listTenants(ownerId, false, 100),
        rentService.listRentRecords(ownerId, period, undefined, 100),
        summaryService.getOwnerSummary(ownerId, propertyId).catch(() => null),
      ]);

      const response = NextResponse.json({
        profile,
        beds,
        tenants,
        rentRecords,
        summary,
        period,
      });
      // Owner-private data — never store in shared/proxy caches.
      response.headers.set('Cache-Control', 'private, no-store');
      return response;
    },
    { roles: ['owner', 'staff'] }
  )
);
