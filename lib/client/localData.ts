'use client';

import type { AuthPanel, PanelSlot } from '@/lib/constants/limits';

/**
 * Clears app-owned client-side storage on logout, scoped to the active panel
 * (and specific account `ownerId`/`slot` when supplied) so logging out one
 * account never clears preferences belonging to other logged-in accounts or
 * panels on the same browser.
 */
export function clearLocalData(
  panel?: AuthPanel,
  opts?: { slot?: PanelSlot | null; ownerId?: string }
): void {
  if (typeof window === 'undefined') return;
  const slot = opts?.slot ?? null;
  const ownerId = opts?.ownerId;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('pgpass_')) continue;
      if (!panel) {
        toRemove.push(key);
      } else if (panel === 'admin') {
        if (
          key.startsWith('pgpass_admin_') &&
          key !== 'pgpass_admin_sidebar_collapsed'
        ) {
          toRemove.push(key);
        }
      } else if (panel === 'resident') {
        if (key.startsWith('pgpass_pin_') || key.startsWith('pgpass_resident_')) {
          toRemove.push(key);
        }
      } else {
        if (ownerId && key === `pgpass_selected_property_${ownerId}`) {
          toRemove.push(key);
        } else if (slot === 0 || (slot === null && !ownerId)) {
          if (key === 'pgpass_selected_property' || key.startsWith('pgpass_owner_')) {
            toRemove.push(key);
          }
        }
      }
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* storage may be unavailable (private mode) — ignore */
  }
  try {
    sessionStorage.clear();
  } catch {
    /* ignore */
  }
}
