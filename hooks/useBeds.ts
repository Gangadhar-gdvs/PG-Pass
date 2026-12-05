'use client';
import { useEffect, useState } from 'react';
import { subscribeToOwnerBeds } from '@/lib/firestore';
import { Bed } from '@/types';

// If the first snapshot hasn't arrived within this window we stop the spinner
// and report an error, rather than loading forever when Firestore is slow,
// unreachable, or a required composite index hasn't been deployed yet.
const FIRST_LOAD_TIMEOUT_MS = 12_000;

export function useBeds(ownerId: string | null, propertyId?: string, initialBeds?: Bed[]) {
  // Seed from the server bootstrap so the first paint shows real beds instead of
  // a skeleton while the Firestore Listen stream opens. The live listener below
  // reconciles to authoritative data on its first snapshot.
  const [beds, setBeds] = useState<Bed[]>(initialBeds ?? []);
  const [loading, setLoading] = useState(!initialBeds);
  const [error, setError] = useState<string | null>(null);
  // The dashboard's bootstrap response usually lands AFTER mount, so the
  // useState initializer above never sees it and the page flashed an empty
  // inventory. Adopt a seed that arrives later during render ("adjust state
  // while rendering", no effect) — but only until the live listener delivers
  // its first snapshot, which is authoritative from then on.
  const [adoptedSeed, setAdoptedSeed] = useState<Bed[] | undefined>(initialBeds);
  const [snapshotSeen, setSnapshotSeen] = useState(false);
  if (initialBeds && initialBeds !== adoptedSeed && !snapshotSeen) {
    setAdoptedSeed(initialBeds);
    setBeds(
      initialBeds.filter((x) => !x.deletedAt && (!propertyId || x.propertyId === propertyId))
    );
    setLoading(false);
  }

  useEffect(() => {
    let settled = false;
    // Reset state for this (re)subscription in a microtask so these don't run
    // synchronously in the effect body (cascading-render lint rule). Behaviour is
    // unchanged: the spinner/errors still clear on mount and on ownerId change.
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

    const unsub = subscribeToOwnerBeds(
      ownerId,
      (items) => {
        settled = true;
        clearTimeout(timeout);
        setSnapshotSeen(true);
        setBeds(items);
        setError(null);
        setLoading(false);
      },
      propertyId,
      (err) => {
        settled = true;
        clearTimeout(timeout);
        // Staff without residents/beds access can't stream beds live (the docs
        // carry residents' names + phones). Not an error: they keep the
        // server's redacted copy from the bootstrap seed.
        setError(err.code === 'permission-denied' ? null : err.code || 'error');
        setLoading(false);
      }
    );

    return () => {
      clearTimeout(timeout);
      unsub();
    };
  }, [ownerId, propertyId]);

  return { beds, loading, error };
}
