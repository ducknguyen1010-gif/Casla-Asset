/** Run `work` over every item, at most `limit` at a time. The first failure rejects. */
export async function forEachPooled<T>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    for (let index = next++; index < items.length; index = next++) await work(items[index]!, index);
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
}

/**
 * Like forEachPooled, but one item failing does not stop the others. Returns, in the order
 * of `items`, what each one threw (`undefined` for the ones that succeeded).
 */
export async function settlePooled<T>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<void>,
  onSettled?: (done: number) => void,
): Promise<unknown[]> {
  const failures = new Array<unknown>(items.length).fill(undefined);
  let done = 0;
  await forEachPooled(items, limit, async (item, index) => {
    try {
      await work(item, index);
    } catch (failure) {
      failures[index] = failure ?? new Error('failed');
    }
    onSettled?.(++done);
  });
  return failures;
}
