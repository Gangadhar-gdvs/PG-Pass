import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { discoveryService } from '@/lib/server/services/discovery.service';

// Public PG detail page — no auth. Listing + gallery photos + reviews + contact.
export const GET = withErrorHandler(
  withRateLimit(
    async (_req: NextRequest, ctx: { params: Promise<{ propertyId: string }> }) => {
      const { propertyId } = await ctx.params;
      const detail = await discoveryService.getListingDetail(propertyId);
      const res = NextResponse.json(detail);
      // Public listing data; short CDN cache (an owner un-listing propagates
      // within ~3 min) keeps repeat views off the free Firestore read quota.
      res.headers.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
      return res;
    },
    // In-memory limiter: the Firestore-backed tier costs a write per call.
    { tier: 'standard', key: 'ip', maxRequests: 60, windowSeconds: 60 }
  )
);
