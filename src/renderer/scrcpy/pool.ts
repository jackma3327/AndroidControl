/**
 * Run an async worker over many items with a fixed concurrency ceiling.
 * Used to fan out scrcpy session starts without saturating USB bandwidth —
 * a dozen devices booting their encoders at once tends to stall the bus.
 * Failures are isolated: a rejected worker doesn't abort its peers.
 */
export async function runPool<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  const width = Math.max(1, Math.min(limit, items.length));
  const runners = Array.from({ length: width }, async () => {
    while (next < items.length) {
      const index = next++;
      await worker(items[index]!, index);
    }
  });
  await Promise.all(runners);
}
