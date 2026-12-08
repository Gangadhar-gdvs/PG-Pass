/**
 * Run `fn` over `items` with at most `concurrency` in flight, starting new work
 * only while `hasTime()` (scale audit S6, 8 Dec 2026). Fan-outs (notice emails,
 * pushes) used to fire hundreds of Gmail/FCM calls at once inside one 30 s
 * request — tripping Gmail's per-user rate limit and the function timeout.
 * Never throws; returns how many items were started and how many failed.
 * Pure (no server imports) so it is unit-testable.
 */
export async function runPool<T>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<unknown>,
  hasTime: () => boolean = () => true
): Promise<{ started: number; failed: number }> {
  let next = 0;
  let failed = 0;
  const worker = async () => {
    while (next < items.length && hasTime()) {
      const item = items[next++];
      try {
        await fn(item);
      } catch {
        failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker));
  return { started: next, failed };
}
