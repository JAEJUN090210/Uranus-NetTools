import { describe, expect, it } from 'vitest';

import type {
  CounterSnapshot,
  DirectionCounters,
  InterfaceCounters,
} from '../../../src/core/traffic/counters';
import { averageOf, maximumOf, type MeterState, runMeter } from '../../../src/core/traffic/meter';
import type { CounterReader } from '../../../src/core/traffic/reader';

function counters(name: string, rx: DirectionCounters, tx: DirectionCounters): InterfaceCounters {
  return { name, rx, tx };
}

/** 정해 둔 카운터를 차례로 돌려주는 reader입니다. 다 쓰면 마지막 것을 계속 돌려줍니다. */
function scripted(snapshots: readonly CounterSnapshot[]): CounterReader & { reads: () => number } {
  let reads = 0;
  return {
    read: () => {
      const snapshot = snapshots[Math.min(reads, snapshots.length - 1)];
      reads += 1;
      return snapshot === undefined
        ? Promise.reject(new Error('no snapshot'))
        : Promise.resolve(snapshot);
    },
    close: () => undefined,
    reads: () => reads,
  };
}

function meter(
  reader: CounterReader,
  count: number | undefined,
  signal = new AbortController().signal,
) {
  return runMeter({ reader, intervalMs: 1, count, signal });
}

describe('runMeter', () => {
  it('turns counter changes into per-second rates using the reader’s clock', async () => {
    const reader = scripted([
      { time: 0, interfaces: [counters('eth0', { bytes: 0, packets: 0 }, { bytes: 0 })] },
      { time: 1000, interfaces: [counters('eth0', { bytes: 1000, packets: 10 }, { bytes: 500 })] },
      { time: 1500, interfaces: [counters('eth0', { bytes: 3000, packets: 30 }, { bytes: 500 })] },
    ]);

    const state = await meter(reader, 2);
    const [eth0] = state.interfaces;

    expect(state.samples).toBe(2);
    expect(state.seconds).toBe(1.5);
    expect(eth0?.rx.bytes).toEqual({ rates: [1000, 4000], total: 3000, seconds: 1.5 });
    expect(eth0?.rx.packets.rates).toEqual([10, 40]);
    expect(eth0?.tx.bytes).toEqual({ rates: [500, 0], total: 500, seconds: 1.5 });
    expect(averageOf(eth0?.rx.bytes ?? { rates: [], total: undefined, seconds: 0 })).toBe(2000);
    expect(maximumOf(eth0?.rx.bytes ?? { rates: [], total: undefined, seconds: 0 })).toBe(4000);
  });

  it('skips an interval in which a counter went backwards', async () => {
    const reader = scripted([
      { time: 0, interfaces: [counters('eth0', { bytes: 1000 }, { bytes: 0 })] },
      { time: 1000, interfaces: [counters('eth0', { bytes: 500 }, { bytes: 0 })] },
      { time: 2000, interfaces: [counters('eth0', { bytes: 1500 }, { bytes: 0 })] },
    ]);

    const [eth0] = (await meter(reader, 2)).interfaces;

    expect(eth0?.rx.bytes).toEqual({ rates: [undefined, 1000], total: 1000, seconds: 1 });
  });

  it('lines up interfaces that appear or vanish while measuring', async () => {
    const reader = scripted([
      { time: 0, interfaces: [counters('eth0', { bytes: 0 }, { bytes: 0 })] },
      {
        time: 1000,
        interfaces: [
          counters('eth0', { bytes: 100 }, { bytes: 0 }),
          counters('tun0', { bytes: 0 }, { bytes: 0 }),
        ],
      },
      { time: 2000, interfaces: [counters('tun0', { bytes: 50 }, { bytes: 0 })] },
    ]);

    const state = await meter(reader, 2);

    expect(state.interfaces.map((entry) => [entry.name, entry.present])).toEqual([
      ['eth0', false],
      ['tun0', true],
    ]);
    expect(state.interfaces[0]?.rx.bytes.rates).toEqual([100, undefined]);
    expect(state.interfaces[1]?.rx.bytes.rates).toEqual([undefined, 50]);
  });

  it('leaves the total empty for a value the system does not report', async () => {
    const reader = scripted([
      { time: 0, interfaces: [counters('en0', { bytes: 0, errors: 0 }, { bytes: 0, drops: 1 })] },
      {
        time: 1000,
        interfaces: [counters('en0', { bytes: 0, errors: 2 }, { bytes: 0, drops: 1 })],
      },
    ]);

    const [en0] = (await meter(reader, 1)).interfaces;

    expect(en0?.rx.errors.total).toBe(2);
    expect(en0?.rx.drops.total).toBeUndefined();
    expect(en0?.tx.drops.total).toBe(0);
  });

  it('reads once more than the number of samples and reports each one', async () => {
    const reader = scripted([
      { time: 0, interfaces: [] },
      { time: 1000, interfaces: [] },
      { time: 2000, interfaces: [] },
      { time: 3000, interfaces: [] },
    ]);
    const seen: number[] = [];

    await runMeter({
      reader,
      intervalMs: 1,
      count: 3,
      signal: new AbortController().signal,
      onSample: (state) => seen.push(state.samples),
    });

    expect(reader.reads()).toBe(4);
    expect(seen).toEqual([0, 1, 2, 3]);
  });

  it('stops when cancelled and keeps what it measured', async () => {
    const controller = new AbortController();
    const reader = scripted(
      Array.from({ length: 10 }, (_, index) => ({
        time: index * 1000,
        interfaces: [counters('eth0', { bytes: index * 10 }, { bytes: 0 })],
      })),
    );

    const state = await runMeter({
      reader,
      intervalMs: 1,
      count: undefined,
      signal: controller.signal,
      onSample: (current: MeterState) => {
        if (current.samples === 2) {
          controller.abort();
        }
      },
    });

    expect(state.samples).toBe(2);
    expect(state.interfaces[0]?.rx.bytes.total).toBe(20);
  });

  it('returns an empty result when cancelled before the first read finishes', async () => {
    const controller = new AbortController();
    const reader: CounterReader = {
      read: () => {
        controller.abort();
        return Promise.reject(new DOMException('aborted', 'AbortError'));
      },
      close: () => undefined,
    };

    const state = await meter(reader, undefined, controller.signal);

    expect(state).toEqual({ samples: 0, seconds: 0, interfaces: [] });
  });

  it('passes on a reader that fails', async () => {
    const reader: CounterReader = {
      read: () => Promise.reject(new Error('PowerShell stopped')),
      close: () => undefined,
    };

    await expect(meter(reader, 1)).rejects.toThrow('PowerShell stopped');
  });
});
