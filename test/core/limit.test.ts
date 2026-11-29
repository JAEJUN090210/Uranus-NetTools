import { setTimeout as delay } from 'node:timers/promises';

import { describe, expect, it } from 'vitest';

import { createLimiter } from '../../src/core/limit';

describe('createLimiter', () => {
  it('never runs more than the limit at once and keeps every result', async () => {
    const limit = createLimiter(3);
    let running = 0;
    let most = 0;
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        limit(async () => {
          running++;
          most = Math.max(most, running);
          await delay(index % 4);
          running--;
          return index;
        }),
      ),
    );

    expect(most).toBe(3);
    expect(results).toEqual(Array.from({ length: 20 }, (_, index) => index));
  });

  it('frees the slot when a task fails', async () => {
    const limit = createLimiter(1);
    await expect(limit(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');

    expect(await limit(() => Promise.resolve('next'))).toBe('next');
  });
});
