import * as React from 'react';
import { RefreshCw } from 'lucide-react';
import { EmptyState } from './empty-state';
import { Button } from './button';

/**
 * Standard "couldn't load — here's why, try again" block. Pairs with
 * `useAsyncData`'s `error` + `reload` so every list page fails the same way
 * (a real message + a Retry) instead of silently rendering an empty page.
 *
 *   if (error) return <LoadError message={error} onRetry={reload} />;
 */
export function LoadError({
  message,
  onRetry,
  title = "Couldn't load this page",
}: {
  message?: string | null;
  onRetry?: () => void;
  title?: string;
}) {
  return (
    <div className="mx-auto max-w-xl py-6">
      <div className="app-card">
        <EmptyState
          icon3d="alert"
          title={title}
          description={
            message ||
            "We couldn't reach the server. This is usually a temporary connection issue — please check your internet and try again."
          }
          action={
            onRetry ? (
              <Button onClick={onRetry}>
                <RefreshCw className="h-4 w-4" />
                <span>Retry</span>
              </Button>
            ) : undefined
          }
        />
      </div>
    </div>
  );
}

/**
 * Restricted-staff state: the listener/API returned 403 because the staff member
 * lacks the permission. Not an outage — don't offer Retry, tell them what to ask for.
 */
export function NoAccess({
  what = 'this section',
  permission,
  featureDisabled = false,
  isOwner = false,
}: {
  what?: string;
  permission?: string;
  /** The PGPass admin turned this feature off for the PG (server code FEATURE_DISABLED). */
  featureDisabled?: boolean;
  /** The viewer is the owner — staff-permission advice doesn't apply to them. */
  isOwner?: boolean;
}) {
  const title = featureDisabled ? 'Turned off for your PG' : 'No access';
  const description = featureDisabled
    ? 'This feature is turned off for your PG — contact PGPass support to turn it on.'
    : isOwner
      ? `You can't open ${what} right now. Please contact PGPass support.`
      : `You don't have permission to see ${what}. Ask the PG owner to grant${
          permission ? ` the "${permission}"` : ''
        } access.`;
  return (
    <div className="mx-auto max-w-xl py-6">
      <div className="app-card">
        <EmptyState icon3d="alert" tint="amber" title={title} description={description} />
      </div>
    </div>
  );
}
