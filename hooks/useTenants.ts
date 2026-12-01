'use client';
import { useEffect, useState } from 'react';
import { subscribeToOwnerTenants } from '@/lib/firestore';
import { Tenant } from '@/types';

// Stop the spinner and report an error if the first snapshot hasn't arrived in
// time (slow/unreachable Firestore or a missing composite index) instead of
// showing an empty list forever.
const FIRST_LOAD_TIMEOUT_MS = 12_000;

export function useTenants(ownerId: string | null, propertyId?: string, initialTenants?: Tenant[]) {
  // Seed from the server bootstrap for an instant first paint; the live listener
  // reconciles on its first snapshot.
  const [tenants, setTenants] = useState<Tenant[]>(initialTenants ?? []);
  const [loading, setLoading] = useState(!initialTenants);
  const [error, setError] = useState<string | null>(null);
  // The dashboard's bootstrap response usually lands AFTER mount, so the
  // useState initializer above never sees it and the page flashed an empty
  // inventory. Adopt a seed that arrives later during render ("adjust state
  // while rendering", no effect) — but only until the live listener delivers
  // its first snapshot, which is authoritative from then on.
  const [adoptedSeed, setAdoptedSeed] = useState<Tenant[] | undefined>(initialTenants);
  const [snapshotSeen, setSnapshotSeen] = useState(false);
  if (initialTenants && initialTenants !== adoptedSeed && !snapshotSeen) {
    setAdoptedSeed(initialTenants);
    setTenants(
      initialTenants.filter((x) => !x.deletedAt && (!propertyId || x.propertyId === propertyId))
    );
    setLoading(false);
  }

  useEffect(() => {
    let settled = false;
    // Reset state for this (re)subscription in a microtask so these don't run
    // synchronously in the effect body (cascading-render lint rule). Behaviour
    // unchanged: spinner/errors clear on mount and on ownerId change.
    if (!ownerId) {
      queueMicrotask(() => {
        setLoading(false);
        setError(null);
      });
      return;
    }

    queueMicrotask(() => {
      setLoading(true);
      setError(null);
    });

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        setLoading(false);
        setError('timeout');
      }
    }, FIRST_LOAD_TIMEOUT_MS);

    const unsub = subscribeToOwnerTenants(
      ownerId,
      (items) => {
        settled = true;
        clearTimeout(timeout);
        setSnapshotSeen(true);
        setTenants(items);
        setError(null);
        setLoading(false);
      },
      propertyId,
      (err) => {
        settled = true;
        clearTimeout(timeout);
        setError(err.code || 'error');
        setLoading(false);
      }
    );

    return () => {
      clearTimeout(timeout);
      unsub();
    };
  }, [ownerId, propertyId]);

  return { tenants, loading, error };
}
