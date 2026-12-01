'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useOwnerSession } from '@/hooks/useOwner';
import { useBeds } from '@/hooks/useBeds';
import { useTenants } from '@/hooks/useTenants';
import { subscribeToOwnerRentRecords } from '@/lib/firestore';
import { apiGet, SessionExpiredError } from '@/lib/client/api';
import { getCurrentPeriod } from '@/lib/utils';
import type { Bed, Owner, RentRecord, Tenant } from '@/types';
import type { DashboardSummary } from '@/components/owner/StatsBar';

const NO_RECORDS: RentRecord[] = [];

/** The billing period at mount (read once in a lazy initializer, never during render). */
export function useCurrentPeriod(): string {
  const [period] = useState(getCurrentPeriod);
  return period;
}

interface BootstrapSeed {
  beds?: Bed[];
  tenants?: Tenant[];
  rentRecords?: RentRecord[];
  period: string;
}

/**
 * Data every owner-console bed view needs, shared by Home (`/dashboard`) and
 * Rooms & Beds (`/beds`):
 *  - one-shot `/api/owners/bootstrap` (profile + beds + residents + rent +
 *    summary) that seeds the first paint,
 *  - live beds / residents listeners (adopting the bootstrap seed),
 *  - a live rent-record listener for `period`,
 *  - accurate whole-PG totals from `/api/owners/summary`.
 * The browser only reads; every change goes through `app/api/**`.
 */
export function useOwnerData(period: string) {
  const { ownerId, properties, selectedPropertyId } = useOwnerSession();
  // Only filter by property when the owner has >1 property — legacy single-PG
  // data has no `propertyId`, so filtering would hide everything.
  const propertyFilter = properties.length > 1 ? selectedPropertyId : undefined;
  const [bootPeriod] = useState(getCurrentPeriod);

  const [owner, setOwner] = useState<Owner | null>(null);
  const [loadingOwner, setLoadingOwner] = useState(true);
  const [ownerError, setOwnerError] = useState<'network' | 'server' | null>(null);
  const [bootstrap, setBootstrap] = useState<BootstrapSeed | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);

  const { beds, loading: bedsLoading, error: bedsError } = useBeds(ownerId, propertyFilter, bootstrap?.beds);
  const { tenants, error: tenantsError } = useTenants(ownerId, propertyFilter, bootstrap?.tenants);

  // Load the profile + first-paint seed. `isCurrent` guards against a slow
  // response for an older ownerId/property resolving after a newer one.
  const reloadOwner = React.useCallback(
    async (isCurrent: () => boolean = () => true) => {
      if (!ownerId) {
        setLoadingOwner(false);
        return;
      }
      setLoadingOwner(true);
      setOwnerError(null);
      // Fail fast instead of spinning forever if the API is unreachable.
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12_000);
      let sessionExpired = false;
      try {
        const qs = new URLSearchParams({ period: bootPeriod });
        if (propertyFilter) qs.set('propertyId', propertyFilter);
        // apiGet (not raw fetch) so a 401 reaches the global session-expiry
        // interceptor, which reloads / redirects instead of a stuck error card.
        const data = await apiGet<{
          profile: Owner | null;
          beds?: Bed[];
          tenants?: Tenant[];
          rentRecords?: RentRecord[];
          summary?: DashboardSummary | null;
          period?: string;
        }>(`/api/owners/bootstrap?${qs.toString()}`, { signal: controller.signal });
        if (!isCurrent()) return;
        // No profile yet → first-time onboarding (the wizard). Not an error.
        setOwner(data.profile ?? null);
        setBootstrap({
          beds: data.beds,
          tenants: data.tenants,
          rentRecords: data.rentRecords,
          period: data.period || bootPeriod,
        });
        if (data.summary) setSummary(data.summary);
      } catch (e: unknown) {
        if (!isCurrent()) return;
        if (e instanceof SessionExpiredError) {
          // Keep the skeleton up until the reload / login redirect lands —
          // otherwise `owner` is still null and an existing PG briefly sees
          // the first-time "Set up your PG" wizard.
          sessionExpired = true;
          // The interceptor owns this; clear the refresh throttle so its reload
          // re-mints the cookie, and don't flash the error card.
          try {
            for (let s = 0; s < 4; s++) {
              sessionStorage.removeItem(`pgp_last_session_refresh_owner_${s}_${ownerId}`);
            }
          } catch {
            /* storage blocked */
          }
          return;
        }
        console.error('Error fetching owner profile:', e);
        const isNetworkOrTimeout =
          (e instanceof Error && e.name === 'AbortError') ||
          (e instanceof TypeError &&
            /failed to fetch|load failed|networkerror|network request failed/i.test(e.message));
        setOwnerError(isNetworkOrTimeout ? 'network' : 'server');
      } finally {
        clearTimeout(timeout);
        if (isCurrent() && !sessionExpired) setLoadingOwner(false);
      }
    },
    [ownerId, propertyFilter, bootPeriod]
  );

  useEffect(() => {
    let active = true;
    // Microtask so reloadOwner's synchronous setState runs after commit, not in
    // the effect body (cascading-render rule). The initial state already shows
    // the skeleton.
    queueMicrotask(() => {
      if (active) reloadOwner(() => active);
    });
    return () => {
      active = false;
    };
  }, [reloadOwner]);

  // Live rent records for `period`. Results are tagged with the subscription key
  // so switching months / properties never shows another key's data, and no
  // state has to be reset inside the effect.
  const rentKey = `${ownerId}|${period}|${propertyFilter ?? ''}`;
  const [rentFeed, setRentFeed] = useState<{ key: string; records: RentRecord[] } | null>(null);
  const [rentFault, setRentFault] = useState<{ key: string; denied: boolean } | null>(null);
  useEffect(() => {
    if (!ownerId) return;
    const key = `${ownerId}|${period}|${propertyFilter ?? ''}`;
    return subscribeToOwnerRentRecords(
      ownerId,
      period,
      (records) => {
        setRentFeed({ key, records });
        setRentFault(null);
      },
      propertyFilter,
      (err) => setRentFault({ key, denied: err.code === 'permission-denied' })
    );
  }, [ownerId, period, propertyFilter]);

  const rentRecords = useMemo<RentRecord[]>(() => {
    if (rentFeed?.key === rentKey) return rentFeed.records;
    // Until the listener's first snapshot, show the bootstrap's records for the
    // same month (scoped like the listener would be).
    if (bootstrap?.rentRecords && bootstrap.period === period) {
      return propertyFilter
        ? bootstrap.rentRecords.filter((r) => r.propertyId === propertyFilter)
        : bootstrap.rentRecords;
    }
    return NO_RECORDS;
  }, [rentFeed, rentKey, bootstrap, period, propertyFilter]);
  const rentError = rentFault?.key === rentKey && !rentFault.denied;
  // Staff without resident/rent permission: the rules deny the listener — that
  // is expected, not an outage. Sticky until a snapshot succeeds.
  const rentDenied = rentFault?.denied === true;

  // A stable signature of rent PAID-state: changes only when a record actually
  // flips paid/unpaid, so totals re-fetch after money moves, not on every tick.
  const paidSignature = useMemo(
    () =>
      rentRecords
        .map((r) => `${r.id}:${r.status === 'paid' ? 1 : 0}`)
        .sort()
        .join('|'),
    [rentRecords]
  );

  // Accurate whole-PG totals (server aggregation — correct even when the live
  // bed window is capped at 100). Refreshes when beds or paid-state change.
  const bedCount = beds.length;
  const bedStatusSignature = useMemo(() => beds.map((b) => b.status).join(','), [beds]);
  useEffect(() => {
    if (!ownerId) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    (async () => {
      try {
        const qs = propertyFilter ? `?propertyId=${encodeURIComponent(propertyFilter)}` : '';
        const res = await fetch(`/api/owners/summary${qs}`, { signal: controller.signal });
        if (res.ok) setSummary(await res.json());
      } catch {
        /* non-fatal — the stat tiles fall back to the live window */
      } finally {
        clearTimeout(timeout);
      }
    })();
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [ownerId, propertyFilter, bedCount, bedStatusSignature, paidSignature]);

  const noResidentAccess = tenantsError === 'permission-denied' || rentDenied;
  const loadFailed = Boolean(
    ownerError || bedsError || (tenantsError && tenantsError !== 'permission-denied') || rentError
  );
  // Only the profile call failed on the server (not a connectivity problem).
  const serverOnlyFailure =
    ownerError === 'server' && !bedsError && !(tenantsError && tenantsError !== 'permission-denied') && !rentError;

  return {
    ownerId,
    propertyFilter,
    owner,
    setOwner,
    loadingOwner,
    beds,
    bedsLoading,
    tenants,
    rentRecords,
    summary,
    paidSignature,
    noResidentAccess,
    loadFailed,
    serverOnlyFailure,
  };
}
