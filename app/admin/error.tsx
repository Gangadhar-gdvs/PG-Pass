'use client';

import { RouteErrorView } from '@/components/ui/route-error-view';
import { adminHref } from '@/components/admin/adminHref';

/**
 * Admin console error boundary — "home" stays inside the console (on both the
 * main host `/admin` and the separate admin host `/`), instead of the root
 * boundary's link to the public landing page.
 */
export default function AdminRouteError({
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
      homeHref={adminHref('/')}
      homeLabel="Go to admin dashboard"
      fullHeight={false}
    />
  );
}
