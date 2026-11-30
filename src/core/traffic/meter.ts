import { setTimeout as delay } from 'node:timers/promises';

import type { CounterSnapshot, DirectionCounters, InterfaceCounters } from './counters';
import type { CounterReader } from './reader';

export type Metric = keyof DirectionCounters;

const METRICS: readonly Metric[] = ['bytes', 'packets', 'errors', 'drops'];
const SIDES = ['rx', 'tx'] as const;

export interface MetricStats {
  /** 구간마다 잰 초당 양입니다. 인터페이스가 없었거나 카운터가 되돌아간 구간은 undefined입니다. */
  readonly rates: readonly (number | undefined)[];
  /** 측정하는 동안 늘어난 양입니다. 운영체제가 이 값을 알려주지 않으면 undefined입니다. */
  readonly total: number | undefined;
  /** 값을 잰 구간의 길이(초)를 더한 것입니다. 평균을 낼 때 씁니다. */
  readonly seconds: number;
}

export type DirectionStats = Readonly<Record<Metric, MetricStats>>;

export interface InterfaceStats {
  readonly name: string;
  readonly rx: DirectionStats;
  readonly tx: DirectionStats;
  /** 마지막으로 읽은 카운터에 이 인터페이스가 있었는지 여부입니다. */
  readonly present: boolean;
}

export interface MeterState {
  /** 끝난 구간 수입니다. 처음 한 번 읽은 직후에는 0입니다. */
  readonly samples: number;
  /** 처음 읽은 때부터 마지막으로 읽은 때까지의 시간(초)입니다. */
  readonly seconds: number;
  /** 한 번이라도 본 인터페이스입니다. 처음 본 순서(운영체제가 알려준 순서)를 지킵니다. */
  readonly interfaces: readonly InterfaceStats[];
}

export interface MeterOptions {
  readonly reader: CounterReader;
  readonly intervalMs: number;
  /** 잴 구간 수입니다. undefined이면 취소될 때까지 잽니다. */
  readonly count: number | undefined;
  readonly signal: AbortSignal;
  /** 처음 읽은 직후와 구간이 끝날 때마다 부릅니다. 여기서 던진 예외는 측정을 멈추고 그대로 올라갑니다. */
  readonly onSample?: (state: MeterState) => void;
}

/** 측정한 시간 전체의 평균입니다. 값을 잴 수 없던 구간은 빼고 계산합니다. */
export function averageOf(stats: MetricStats): number | undefined {
  return stats.total === undefined || stats.seconds <= 0 ? undefined : stats.total / stats.seconds;
}

export function maximumOf(stats: MetricStats): number | undefined {
  const values = stats.rates.filter((rate) => rate !== undefined);
  return values.length === 0 ? undefined : Math.max(...values);
}

interface MetricAccumulator {
  readonly rates: (number | undefined)[];
  total: number | undefined;
  seconds: number;
}

type DirectionAccumulator = Record<Metric, MetricAccumulator>;

interface Accumulator {
  readonly name: string;
  readonly rx: DirectionAccumulator;
  readonly tx: DirectionAccumulator;
  present: boolean;
}

function newDirection(padding: number): DirectionAccumulator {
  const make = (): MetricAccumulator => ({
    rates: new Array<number | undefined>(padding).fill(undefined),
    total: undefined,
    seconds: 0,
  });
  return { bytes: make(), packets: make(), errors: make(), drops: make() };
}

/** 한 구간의 변화를 더합니다. 카운터가 줄었으면 장치가 다시 시작됐거나 값이 넘친 것이라 그 구간은 버립니다. */
function record(
  stats: MetricAccumulator,
  before: number | undefined,
  after: number | undefined,
  seconds: number,
): void {
  if (after !== undefined) {
    stats.total ??= 0;
  }
  const change = before === undefined || after === undefined ? undefined : after - before;
  if (change === undefined || change < 0 || seconds <= 0) {
    stats.rates.push(undefined);
    return;
  }
  stats.rates.push(change / seconds);
  stats.total = (stats.total ?? 0) + change;
  stats.seconds += seconds;
}

function viewDirection(direction: DirectionAccumulator): DirectionStats {
  const view = ({ rates, total, seconds }: MetricAccumulator): MetricStats => ({
    rates,
    total,
    seconds,
  });
  return {
    bytes: view(direction.bytes),
    packets: view(direction.packets),
    errors: view(direction.errors),
    drops: view(direction.drops),
  };
}

/** 읽은 카운터를 인터페이스별로 쌓습니다. 모든 인터페이스의 rates 길이는 언제나 끝난 구간 수와 같습니다. */
class Tracker {
  private readonly accumulators = new Map<string, Accumulator>();
  private first: number | undefined;
  private last: number | undefined;
  private samples = 0;

  start(snapshot: CounterSnapshot): void {
    this.first = snapshot.time;
    this.last = snapshot.time;
    for (const counters of snapshot.interfaces) {
      const accumulator = this.accumulatorFor(counters.name);
      accumulator.present = true;
      for (const side of SIDES) {
        for (const metric of METRICS) {
          if (counters[side][metric] !== undefined) {
            accumulator[side][metric].total = 0;
          }
        }
      }
    }
  }

  add(previous: CounterSnapshot, current: CounterSnapshot): void {
    // 새로 나타난 인터페이스는 지난 구간들을 빈 값으로 채워 다른 인터페이스와 길이를 맞춥니다.
    for (const counters of current.interfaces) {
      this.accumulatorFor(counters.name);
    }
    this.samples += 1;
    this.last = current.time;
    const seconds = (current.time - previous.time) / 1000;
    const before = byName(previous.interfaces);
    const after = byName(current.interfaces);
    for (const accumulator of this.accumulators.values()) {
      const old = before.get(accumulator.name);
      const now = after.get(accumulator.name);
      accumulator.present = now !== undefined;
      for (const side of SIDES) {
        for (const metric of METRICS) {
          record(accumulator[side][metric], old?.[side][metric], now?.[side][metric], seconds);
        }
      }
    }
  }

  state(): MeterState {
    return {
      samples: this.samples,
      seconds:
        this.first === undefined || this.last === undefined ? 0 : (this.last - this.first) / 1000,
      interfaces: [...this.accumulators.values()].map((accumulator) => ({
        name: accumulator.name,
        rx: viewDirection(accumulator.rx),
        tx: viewDirection(accumulator.tx),
        present: accumulator.present,
      })),
    };
  }

  private accumulatorFor(name: string): Accumulator {
    let accumulator = this.accumulators.get(name);
    if (accumulator === undefined) {
      accumulator = {
        name,
        rx: newDirection(this.samples),
        tx: newDirection(this.samples),
        present: false,
      };
      this.accumulators.set(name, accumulator);
    }
    return accumulator;
  }
}

function byName(interfaces: readonly InterfaceCounters[]): Map<string, InterfaceCounters> {
  return new Map(interfaces.map((counters) => [counters.name, counters]));
}

/**
 * 카운터를 처음 한 번 읽고, 간격마다 다시 읽어 그 차이로 속도를 계산합니다.
 * 취소되면 그때까지 잰 결과를 돌려줍니다. 처음 읽기 전에 취소되면 빈 결과입니다.
 */
export async function runMeter(options: MeterOptions): Promise<MeterState> {
  const tracker = new Tracker();
  // await 하는 동안 취소될 수 있으므로 매번 신호를 다시 읽습니다.
  const cancelled = () => options.signal.aborted;
  const read = async (): Promise<CounterSnapshot | undefined> => {
    try {
      return await options.reader.read();
    } catch (error) {
      if (cancelled()) {
        return undefined;
      }
      throw error;
    }
  };

  let previous = await read();
  if (previous === undefined) {
    return tracker.state();
  }
  // 처음 읽을 때는 도우미 프로세스를 띄우느라 오래 걸릴 수 있어서, 첫 간격은 다 읽은 때부터 셉니다.
  let startedAt = performance.now();
  tracker.start(previous);
  options.onSample?.(tracker.state());

  for (let samples = 0; options.count === undefined || samples < options.count; samples++) {
    // 읽는 데 걸린 시간과 상관없이 처음 정한 간격을 지킵니다.
    const remaining = options.intervalMs - (performance.now() - startedAt);
    try {
      await delay(Math.max(0, remaining), undefined, { signal: options.signal });
    } catch {
      break;
    }
    startedAt = performance.now();
    const current = await read();
    if (current === undefined) {
      break;
    }
    tracker.add(previous, current);
    previous = current;
    options.onSample?.(tracker.state());
  }
  return tracker.state();
}
