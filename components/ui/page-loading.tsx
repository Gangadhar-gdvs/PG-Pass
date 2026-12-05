import { Skeleton } from '@/components/ui/skeleton';
import { StatGridSkeleton, ListSkeleton } from '@/components/ui/skeletons';

/**
 * Neutral "this page is loading" scaffold (page heading + stat row + list).
 * Used by the route `loading.tsx` files and by the instant tab/menu feedback
 * (`NavPendingContent`) so every panel shows the same skeleton while the next
 * page arrives — never the previous page under a newly highlighted tab.
 */
export function PageLoadingSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <span className="sr-only">Loading…</span>
      <div className="flex items-center gap-3">
        <Skeleton className="h-11 w-11 rounded-2xl sm:h-12 sm:w-12" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-3 w-56 rounded-full" />
        </div>
      </div>
      <StatGridSkeleton count={4} />
      <ListSkeleton rows={4} />
    </div>
  );
}
