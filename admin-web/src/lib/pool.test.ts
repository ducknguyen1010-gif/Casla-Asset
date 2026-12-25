import { describe, expect, it } from 'vitest';
import { forEachPooled, settlePooled } from './pool';

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe('forEachPooled', () => {
  it('visits every item without exceeding the limit', async () => {
    const seen: number[] = [];
    let running = 0;
    let peak = 0;
    await forEachPooled([0, 1, 2, 3, 4, 5, 6], 3, async (item) => {
      peak = Math.max(peak, ++running);
      await tick();
      seen.push(item);
      running--;
    });
    expect(seen.sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(peak).toBe(3);
  });

  it('does nothing for an empty list', async () => {
    await forEachPooled([], 4, async () => {
      throw new Error('never called');
    });
  });
});

describe('settlePooled', () => {
  it('keeps going after a failure and reports failures in item order', async () => {
    const progress: number[] = [];
    const failures = await settlePooled(
      ['a', 'b', 'c', 'd'],
      2,
      async (item) => {
        await tick();
        if (item === 'b' || item === 'd') throw new Error(`no ${item}`);
      },
      (done) => progress.push(done),
    );
    expect(failures.map((failure) => (failure as Error | undefined)?.message)).toEqual([
      undefined,
      'no b',
      undefined,
      'no d',
    ]);
    expect(progress).toEqual([1, 2, 3, 4]);
  });
});
