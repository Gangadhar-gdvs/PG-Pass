import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withAuth, AuthContext } from '@/lib/server/api/withAuth';
import { ownersService } from '@/lib/server/services/owners.service';
import { bedsService, redactBedResidents } from '@/lib/server/services/beds.service';
import { tenantsService } from '@/lib/server/services/tenants.service';
import { rentService } from '@/lib/server/services/rent.service';
import { summaryService } from '@/lib/server/services/summary.service';
import { errorMessage, getCurrentPeriod } from '@/lib/utils';
import { getStaffPermissions } from '@/lib/server/auth/entitlements';
import { STAFF_PERMISSIONS } from '@/lib/constants/permissions';

/**
 * Isolate non-profile bootstrap sub-queries so a missing or still-building
 * Firestore composite index never 500s the whole dashboard load — the client's
 * real-time `onSnapshot` listeners do not require `orderBy` composite indexes
 * and reconcile the lists automatically.
 */
function degradeSubQuery<T>(label: string, promise: Promise<T>): Promise<T | undefined> {
  return promise.catch((err: unknown) => {
    console.warn(
      `bootstrap: ${label} failed, degrading to live listener:`,
      errorMessage(err, 'unknown error')
    );
    return undefined;
  });
}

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

      // Residents (incl. their pass tokens + phones) and rent records only for
      // owners and staff holding manage_tenants|collect_rent — the same gate as
      // /api/tenants and the Firestore rules. Others get them omitted (the
      // client's listeners then show the existing "no access" state).
      let canSeeResidents = ctx.auth.role !== 'staff';
      if (!canSeeResidents) {
        const perms = await getStaffPermissions(ctx.auth.uid);
        canSeeResidents =
          perms.includes(STAFF_PERMISSIONS.MANAGE_TENANTS) || perms.includes(STAFF_PERMISSIONS.COLLECT_RENT);
      }

      const [profile, beds, tenants, rentRecords, summary] = await Promise.all([
        ownersService.getClientProfile(ownerId),
        degradeSubQuery('listBeds', bedsService.listBeds(ownerId, 100)),
        canSeeResidents
          ? degradeSubQuery('listTenants', tenantsService.listTenants(ownerId, false, 100))
          : Promise.resolve(undefined),
        canSeeResidents
          ? degradeSubQuery('listRentRecords', rentService.listRentRecords(ownerId, period, undefined, 100))
          : Promise.resolve(undefined),
        summaryService.getOwnerSummary(ownerId, propertyId).catch(() => null),
      ]);

      const response = NextResponse.json({
        profile,
        beds: beds ? redactBedResidents(beds, canSeeResidents) : beds,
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
