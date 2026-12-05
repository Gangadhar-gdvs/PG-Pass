import { PageLoadingSkeleton } from '@/components/ui/page-loading';

/** Route-level loading UI — the next page's skeleton shows the moment it's opened. */
export default function Loading() {
  return <PageLoadingSkeleton />;
}
