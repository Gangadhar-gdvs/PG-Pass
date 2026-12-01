'use client';

import { RouteErrorView } from '@/components/ui/route-error-view';

/**
 * Root route-level error boundary (landing, login, portal, admin…). The owner
 * and resident groups have their own boundaries that render INSIDE their shell.
 */
export default function RouteError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return <RouteErrorView error={error} retry={retry} homeHref="/" homeLabel="Go home" />;
}
