import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/server/api/withErrorHandler';
import { withRateLimit } from '@/lib/server/api/withRateLimit';
import { discoveryService } from '@/lib/server/services/discovery.service';

// Public PG search — no auth. Returns only public-safe fields.
export const GET = withErrorHandler(
  withRateLimit(
    async (req: NextRequest) => {
      const url = new URL(req.url);
      const city = url.searchParams.get('city') || undefined;
      const q = url.searchParams.get('q') || undefined;
      const cursorParam = url.searchParams.get('cursor');
      const cursor = cursorParam && /^[A-Za-z0-9_-]{1,128}$/.test(cursorParam) ? cursorParam : undefined;
      const { listings, nextCursor } = await discoveryService.search({ city, q, cursor });
      const res = NextResponse.json({ listings, nextCursor });
      // Public, non-personal data: let the CDN absorb repeat searches so a
      // scraper can't burn the free Firestore read quota (~60 reads/search).
      res.headers.set('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=600');
      return res;
    },
    // In-memory limiter: the Firestore-backed tier costs a write per call.
    { tier: 'standard', key: 'ip', maxRequests: 60, windowSeconds: 60 }
  )
);
