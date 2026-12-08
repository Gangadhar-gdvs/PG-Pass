/**
 * A tiny in-memory TTL cache with a hard size cap (scale audit S11, 8 Dec 2026).
 *
 * The auth hot path caches account status / staff permissions / PG features /
 * admin entitlements for 60 s per server instance. A plain `Map` never evicted,
 * so a long-lived instance serving lakhs of distinct users grew without bound.
 * This keeps at most `maxEntries` (oldest-inserted evicted first; a re-set moves
 * a key to the back) and drops expired entries on read.
 *
 * Pure (no server imports) so it is unit-testable.
 */
export class TtlCache<V> {
  private readonly map = new Map<string, { value: V; expiresAt: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 5000
  ) {}

  get(key: string, now: number = Date.now()): V | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= now) {
      this.map.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: V, now: number = Date.now()): void {
    this.map.delete(key); // re-insert at the back (newest)
    this.map.set(key, { value, expiresAt: now + this.ttlMs });
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  delete(key: string): void {
    this.map.delete(key);
  }

  get size(): number {
    return this.map.size;
  }
}
