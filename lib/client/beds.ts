'use client';

import { apiGet } from '@/lib/client/api';
import type { Bed } from '@/types';

/**
 * Every bed of the signed-in owner, page by page (the live grid only holds the
 * first 100). Capped at 2,000 beds as a safety stop.
 */
export async function loadAllBeds(): Promise<Bed[]> {
  const all: Bed[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const qs = new URLSearchParams({ limit: '100', ...(cursor ? { startAfter: cursor } : {}) });
    const { beds = [] } = await apiGet<{ beds?: Bed[] }>(`/api/beds?${qs.toString()}`);
    all.push(...beds);
    if (beds.length < 100) break;
    cursor = beds[beds.length - 1].id;
  }
  return all;
}
