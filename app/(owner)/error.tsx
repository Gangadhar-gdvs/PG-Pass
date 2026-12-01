'use client';

import { RouteErrorView } from '@/components/ui/route-error-view';

/**
 * Owner/staff error boundary. Sits inside the (owner) layout, so a crashing page
 * keeps the header + tab bar and the owner can navigate away or retry.
 */
export default function OwnerRouteError({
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
      homeHref="/dashboard"
      homeLabel="Go to dashboard"
      fullHeight={false}
    />
  );
}
