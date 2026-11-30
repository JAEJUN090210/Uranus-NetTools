import { describe, expect, it } from 'vitest';

import { calculateMos, rateR, rToMos } from '../../../src/core/ping/mos';
import type { PingStats } from '../../../src/core/ping/stats';

function stats(avg: number | undefined, jitter: number | undefined, loss: number): PingStats {
  return {
    sent: 20,
    received: avg === undefined ? 0 : 20,
    loss,
    ...(avg === undefined ? {} : { avg }),
    ...(jitter === undefined ? {} : { jitter }),
  };
}

describe('calculateMos', () => {
  it('adds twice the jitter and 10 ms to the average latency', () => {
    const calculation = calculateMos(stats(31.2, 2.1, 0));

    expect(calculation).toMatchObject({
      latency: 31.2,
      jitter: 2.1,
      effectiveLatency: 45.4,
      lossPenalty: 0,
      estimate: { score: 4.39, r: 92.1, rating: 'excellent' },
    });
    expect(calculation?.latencyPenalty).toBeCloseTo(45.4 / 40);
  });

  it('takes 2.5 points per percent of loss and a steeper slope from 160 ms', () => {
    const calculation = calculateMos(stats(180.3, 40.2, 10));

    expect(calculation?.effectiveLatency).toBeCloseTo(270.7);
    expect(calculation?.latencyPenalty).toBeCloseTo(15.07);
    expect(calculation?.lossPenalty).toBe(25);
    expect(calculation?.estimate).toEqual({ score: 2.74, r: 53.1, rating: 'bad' });
  });

  it('joins both latency slopes at 160 ms', () => {
    expect(calculateMos(stats(150, 0, 0))?.latencyPenalty).toBe(4);
    expect(calculateMos(stats(149.9, 0, 0))?.latencyPenalty).toBeCloseTo(3.9975);
    expect(calculateMos(stats(150.1, 0, 0))?.latencyPenalty).toBeCloseTo(4.01);
  });

  it('treats a missing jitter as zero', () => {
    expect(calculateMos(stats(20, undefined, 0))).toMatchObject({
      jitter: 0,
      effectiveLatency: 30,
    });
  });

  it('cannot score a run without replies', () => {
    expect(calculateMos(stats(undefined, undefined, 100))).toBeUndefined();
  });

  it('stops R at zero and the score at 1 under heavy loss', () => {
    const calculation = calculateMos(stats(20, 1, 50));

    // 93.2 - 32 / 40 - 2.5 * 50
    expect(calculation?.rawR).toBeCloseTo(-32.6);
    expect(calculation?.estimate).toEqual({ score: 1, r: 0, rating: 'bad' });
  });

  it('rates the rounded R so the shown R and the rating agree', () => {
    // 93.2 - 129.6 / 40 = 89.96, shown as R 90.0
    expect(calculateMos(stats(119.6, 0, 0))?.estimate).toEqual({
      score: 4.34,
      r: 90,
      rating: 'excellent',
    });
  });
});

describe('rToMos', () => {
  it.each([
    [0, 1],
    [50, 2.58],
    [60, 3.1],
    [70, 3.6],
    [80, 4.02],
    [90, 4.34],
    [93.2, 4.41],
    [100, 4.5],
  ])('maps R %d to MOS %d', (r, mos) => {
    expect(rToMos(r)).toBeCloseTo(mos, 2);
  });

  it('never goes below 1 for very low R', () => {
    expect(rToMos(5)).toBe(1);
    expect(rToMos(-10)).toBe(1);
  });
});

describe('rateR', () => {
  it.each([
    [93.2, 'excellent'],
    [90, 'excellent'],
    [89.9, 'good'],
    [80, 'good'],
    [79.9, 'fair'],
    [70, 'fair'],
    [60, 'poor'],
    [59.9, 'bad'],
    [0, 'bad'],
  ])('rates R %d as %s', (r, rating) => {
    expect(rateR(r)).toBe(rating);
  });
});
