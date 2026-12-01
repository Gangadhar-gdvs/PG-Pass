'use client';

import { RouteErrorView } from '@/components/ui/route-error-view';

/**
 * Resident error boundary. Sits inside the (resident) layout, so a crashing page
 * keeps the resident shell and offers a way back home.
 */
export default function ResidentRouteError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <RouteErrorView
      error={error}
      retry={retry}
      homeHref="/resident/home"
      homeLabel="Go to my home"
      fullHeight={false}
    />
  );
}
