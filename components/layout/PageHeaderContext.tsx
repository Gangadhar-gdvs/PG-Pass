'use client';

import React, { createContext, useContext, useState, useCallback, useMemo } from 'react';
import type { Icon3DName } from '@/components/brand/Icon3D';
import type { Tint } from '@/components/brand/Icon3D';

/**
 * Lets a page publish its title + icon UP to the shared GlobalHeader, so the
 * header shows "<icon> <Page title>" on inner pages (and the PGPass logo on home
 * pages, where no page title is set). The page's `PageHeader` component is the
 * single source — it writes here on mount and clears on unmount.
 */
export interface PageHeaderInfo {
  title: React.ReactNode;
  icon?: Icon3DName | React.ReactNode;
  tint?: Tint;
}

interface PageHeaderContextValue {
  info: PageHeaderInfo | null;
  setInfo: (info: PageHeaderInfo | null) => void;
}

const PageHeaderContext = createContext<PageHeaderContextValue | null>(null);

export function PageHeaderProvider({ children }: { children: React.ReactNode }) {
  const [info, setInfoState] = useState<PageHeaderInfo | null>(null);
  const setInfo = useCallback((next: PageHeaderInfo | null) => setInfoState(next), []);
  const value = useMemo(() => ({ info, setInfo }), [info, setInfo]);
  return <PageHeaderContext.Provider value={value}>{children}</PageHeaderContext.Provider>;
}

/** Read the current page's header info (used by GlobalHeader). Safe outside a provider. */
export function usePageHeaderInfo(): PageHeaderInfo | null {
  return useContext(PageHeaderContext)?.info ?? null;
}

/**
 * Publish the current page's header info. No-op (returns a noop setter) when
 * there's no provider, so PageHeader stays usable on standalone pages (e.g. the
 * /t portal) that aren't inside a shell.
 */
export function usePublishPageHeader(): (info: PageHeaderInfo | null) => void {
  return useContext(PageHeaderContext)?.setInfo ?? (() => {});
}
