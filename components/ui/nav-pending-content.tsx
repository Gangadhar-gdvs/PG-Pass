'use client';

import React, { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { clearNavPending, isNavStillPending, useNavPending } from '@/lib/client/navPending';
import { PageLoadingSkeleton } from '@/components/ui/page-loading';

/**
 * Wraps a shell's page area. While a tapped tab/menu link is on its way, the
 * previous page is hidden (kept mounted — no lost state if the tap is undone)
 * and the loading skeleton is shown, so the screen always matches the
 * highlighted tab. As soon as the URL moves, the new page renders.
 */
export function NavPendingContent({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const pending = useNavPending();
  const waiting = isNavStillPending(pending, pathname);

  // The route moved (or the tap is no longer relevant) → drop the pending state.
  useEffect(() => {
    if (pending && !waiting) clearNavPending();
  }, [pending, waiting]);

  return (
    <>
      {waiting && <PageLoadingSkeleton />}
      <div className={waiting ? 'hidden' : 'contents'} aria-hidden={waiting || undefined}>
        {children}
      </div>
    </>
  );
}
