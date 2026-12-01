'use client';

import React from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';

/**
 * "Couldn't load …" card for pages fed by `useOwnerData` (never spin forever).
 * Retry is a full reload: it re-runs the server-gated layout (re-validating the
 * session) AND re-mounts the live listeners — re-calling a loader alone can't
 * clear a listener error or re-subscribe a dropped stream.
 */
export function OwnerDataError({ title, serverOnly }: { title: string; serverOnly: boolean }) {
  return (
    <div className="mx-auto max-w-xl py-6">
      <div className="app-card">
        <EmptyState
          icon3d="alert"
          title={title}
          description={
            serverOnly
              ? 'We hit a temporary server issue. Please try again in a moment.'
              : 'We couldn’t reach the server in time. This is usually a temporary connection issue. Please check your internet and try again.'
          }
          action={
            <Button onClick={() => window.location.reload()}>
              <RefreshCw className="h-4 w-4" />
              <span>Retry</span>
            </Button>
          }
        />
      </div>
    </div>
  );
}
