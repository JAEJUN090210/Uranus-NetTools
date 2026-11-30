import { Command, Option } from 'commander';

import { UserError } from '../cli/errors';
import { parsePositiveInteger, parsePositiveNumber } from '../cli/parsers';
import type { Runtime } from '../cli/runtime';
import { listInterfaces } from '../core/local/interfaces';
import {
  averageOf,
  type DirectionStats,
  type InterfaceStats,
  maximumOf,
  type MeterState,
  type MetricStats,
  runMeter,
} from '../core/traffic/meter';
import {
  type CounterReader,
  createCounterReader,
  type ReaderOptions,
} from '../core/traffic/reader';
import { Output } from '../ui/output';
import { renderSparkline } from '../ui/sparkline';
import { type Column, renderTable } from '../ui/table';
import { formatBitRate, formatByteRate, formatBytes, formatCount } from '../ui/units';
import { displayWidth, truncateDisplay } from '../ui/width';

/** 파이프나 --json처럼 제자리에 다시 그릴 수 없을 때 -c가 없으면 재는 구간 수입니다. */
const PIPE_COUNT = 5;
/** 터미널이 좁아도 히스토리는 이만큼 남기고, 넓어도 이보다 길게 그리지 않습니다. */
const MIN_HISTORY = 10;
const MAX_HISTORY = 60;
/** 긴 인터페이스 이름을 잘라도 이만큼은 남깁니다. */
const MIN_NAME_WIDTH = 10;
/** 표의 열 사이 간격(ui/table.ts)입니다. */
const GAP_WIDTH = 2;
/** 히스토리의 가장 높은 막대는 적어도 100 kbps(12,500 B/s)를 뜻해서, 잡음은 바닥에 머뭅니다. */
const MINIMUM_BYTE_SPAN = 100_000 / 8;
const MINIMUM_PACKET_SPAN = 100;

interface TrafficOptions {
  readonly interval: number;
  readonly count?: number;
  readonly all?: boolean;
  readonly bytes?: boolean;
  readonly packets?: boolean;
  readonly errors?: boolean;
}

/** 테스트에서 실제 시스템 대신 가짜를 넣을 수 있도록 모아 둡니다. */
export interface TrafficServices {
  readonly createReader: (options: ReaderOptions) => CounterReader;
  /** 실제 주소(루프백·링크로컬 제외)가 있는 인터페이스 이름입니다. unt local과 같은 기준입니다. */
  readonly addressed: () => ReadonlySet<string>;
}

const defaultServices: TrafficServices = {
  createReader: createCounterReader,
  addressed: () => new Set(listInterfaces().map((entry) => entry.name)),
};

/** 표에 무엇을 어떤 단위로 보여줄지입니다. */
interface Style {
  readonly metric: 'bytes' | 'packets';
  readonly rate: (perSecond: number) => string;
  readonly total: (amount: number) => string;
  /** 히스토리의 가장 높은 막대가 적어도 이 값(metric의 초당 양)을 뜻합니다. */
  readonly minimumSpan: number;
}

interface View {
  readonly style: Style;
  readonly output: Output;
  readonly errors: boolean;
  readonly all: boolean;
  readonly interval: number;
  /** 잴 구간 수입니다. undefined이면 Ctrl+C를 누를 때까지 잽니다. */
  readonly count: number | undefined;
}

export function createTrafficCommand(
  runtime: Runtime,
  services: TrafficServices = defaultServices,
): Command {
  return new Command('traffic')
    .description('show how fast each network interface is receiving and sending, live')
    .argument('[interfaces...]', 'interfaces to show: an exact name, or part of one')
    .addOption(
      new Option('-i, --interval <seconds>', 'seconds between samples')
        .argParser(parsePositiveNumber)
        .default(1),
    )
    .addOption(
      new Option(
        '-c, --count <n>',
        `samples to take, then stop (default: until Ctrl+C on a terminal, ${PIPE_COUNT} otherwise)`,
      ).argParser(parsePositiveInteger),
    )
    .option('-a, --all', 'show loopback and interfaces without an address')
    .addOption(
      new Option('--bytes', 'show bytes per second instead of bits per second').conflicts(
        'packets',
      ),
    )
    .option('--packets', 'show packets per second instead of bits per second')
    .option('--errors', 'add columns with the errors and drops counted while measuring')
    .action(async (names: string[], options: TrafficOptions, command: Command) => {
      const output = new Output(runtime, command.optsWithGlobals());
      await measure(names, options, runtime, services, output);
    });
}

async function measure(
  names: readonly string[],
  options: TrafficOptions,
  runtime: Runtime,
  services: TrafficServices,
  output: Output,
): Promise<void> {
  // 터미널에서만 표를 제자리에서 다시 그리고, 파이프와 --json은 다 잰 뒤 한 번 출력합니다.
  const live = !output.json && runtime.stdout.isTTY === true;
  const planned = options.count ?? PIPE_COUNT;
  const view: View = {
    style: styleFor(options),
    output,
    errors: options.errors === true,
    all: options.all === true,
    interval: options.interval,
    count: live ? options.count : planned,
  };
  const selection = new Selection(names, view.all, services.addressed);
  const screen = live ? new Screen(runtime) : undefined;
  const plan =
    planned === 1
      ? `Measuring for ${options.interval} s...`
      : `Measuring ${planned} times, every ${options.interval} s...`;

  const reader = services.createReader({
    platform: runtime.platform,
    env: runtime.env,
    signal: runtime.signal,
    onDebug: (message) => {
      output.debug(message);
    },
  });
  let state: MeterState;
  try {
    state = await runMeter({
      reader,
      intervalMs: options.interval * 1000,
      count: view.count,
      signal: runtime.signal,
      onSample: (current) => {
        // 이름을 못 찾으면 여기서 에러가 나므로, 안내는 처음 읽고 이름을 확인한 뒤에 보여줍니다.
        const shown = selection.update(current);
        if (screen !== undefined) {
          screen.draw(liveFrame(current, shown, view, runtime.stdout.columns));
        } else if (current.samples === 0) {
          output.hint(plan);
        }
      },
    });
  } finally {
    reader.close();
  }

  const shown = selection.update(state);
  output.result(toReport(state, shown, options.interval), () => {
    printResult(state, shown, view, screen, runtime.stdout.columns);
  });
}

function styleFor(options: TrafficOptions): Style {
  if (options.packets === true) {
    return {
      metric: 'packets',
      rate: (perSecond) => `${formatCount(perSecond)} pkt/s`,
      total: (amount) => `${formatCount(amount)} ${amount === 1 ? 'pkt' : 'pkts'}`,
      minimumSpan: MINIMUM_PACKET_SPAN,
    };
  }
  return {
    metric: 'bytes',
    rate: options.bytes === true ? formatByteRate : formatBitRate,
    total: formatBytes,
    minimumSpan: MINIMUM_BYTE_SPAN,
  };
}

interface NameFilter {
  readonly text: string;
  /** 정확히 같은 이름이 있던 필터입니다. 아니면 이름의 일부로 찾습니다. */
  readonly exact: boolean;
}

/** 정확히 같은 이름(대소문자 무시)이 있으면 그것만, 없으면 이름에 들어 있는 것을 모두 고릅니다. */
function resolveFilters(available: readonly string[], names: readonly string[]): NameFilter[] {
  const lower = available.map((name) => name.toLowerCase());
  return names.map((name) => {
    const text = name.toLowerCase();
    if (lower.includes(text)) {
      return { text, exact: true };
    }
    if (lower.some((candidate) => candidate.includes(text))) {
      return { text, exact: false };
    }
    throw new UserError(`no interface matches "${name}" (available: ${available.join(', ')})`);
  });
}

function matchesAny(name: string, filters: readonly NameFilter[]): boolean {
  const lower = name.toLowerCase();
  return filters.some((filter) =>
    filter.exact ? lower === filter.text : lower.includes(filter.text),
  );
}

/**
 * 보여줄 인터페이스를 고릅니다. 기본은 주소가 있는 것만이고, 이름을 주면 주소와 상관없이 그 인터페이스입니다.
 * 측정 중에 새로 생긴 인터페이스(VPN 연결 등)는 다음 갱신부터 보이고, 한 번 보인 줄은 사라져도 남깁니다.
 */
class Selection {
  private readonly shown = new Set<string>();
  private filters: NameFilter[] | undefined;

  constructor(
    private readonly names: readonly string[],
    private readonly all: boolean,
    private readonly addressed: () => ReadonlySet<string>,
  ) {}

  update(state: MeterState): InterfaceStats[] {
    if (state.interfaces.length === 0) {
      return [];
    }
    if (this.names.length > 0) {
      this.filters ??= resolveFilters(
        state.interfaces.map((entry) => entry.name),
        this.names,
      );
    }
    const addressed = this.filters === undefined && !this.all ? this.addressed() : undefined;
    for (const entry of state.interfaces) {
      if (!this.shown.has(entry.name) && this.picks(entry, addressed)) {
        this.shown.add(entry.name);
      }
    }
    return state.interfaces.filter((entry) => this.shown.has(entry.name));
  }

  private picks(entry: InterfaceStats, addressed: ReadonlySet<string> | undefined): boolean {
    if (this.filters !== undefined) {
      return matchesAny(entry.name, this.filters);
    }
    return addressed === undefined || (entry.present && addressed.has(entry.name));
  }
}

/** 터미널에서 앞서 그린 줄 위로 커서를 올려 지운 뒤 다시 그립니다. */
class Screen {
  private lines = 0;

  constructor(private readonly runtime: Runtime) {}

  draw(text: string): void {
    this.runtime.stdout.write(`${this.erase()}${text}\n`);
    this.lines = countRows(text, this.runtime.stdout.columns);
  }

  clear(): void {
    this.runtime.stdout.write(this.erase());
    this.lines = 0;
  }

  private erase(): string {
    return this.lines > 0 ? `\u001b[${this.lines}F\u001b[J` : '';
  }
}

/** 터미널에서 차지하는 줄 수입니다. 폭을 넘어 줄바꿈된 줄은 그만큼 더 셉니다. */
function countRows(text: string, columns: number | undefined): number {
  return text.split('\n').reduce((total, line) => {
    const width = displayWidth(line);
    const rows =
      columns === undefined || columns <= 0 || width === 0 ? 1 : Math.ceil(width / columns);
    return total + rows;
  }, 0);
}

interface Row {
  readonly name: string;
  readonly direction: 'RX' | 'TX';
  readonly stats: DirectionStats;
  readonly present: boolean;
}

/** 인터페이스마다 받기(RX)와 보내기(TX) 두 줄입니다. 이름은 첫 줄에만 씁니다. */
function toRows(interfaces: readonly InterfaceStats[]): Row[] {
  return interfaces.flatMap((entry): Row[] => [
    { name: entry.name, direction: 'RX', stats: entry.rx, present: entry.present },
    { name: '', direction: 'TX', stats: entry.tx, present: entry.present },
  ]);
}

interface Layout {
  /** 멈춘 뒤의 표입니다. NOW 대신 TOTAL을 보여줍니다. */
  readonly final: boolean;
  /** 히스토리 칸 수입니다. 그리지 않으면 undefined입니다. */
  readonly history: number | undefined;
  /** 이름을 이 폭으로 자릅니다. 자르지 않으면 undefined입니다. */
  readonly nameWidth: number | undefined;
}

function columnsFor(view: View, layout: Layout): Column<Row>[] {
  const { style, output } = view;
  const stats = (row: Row): MetricStats => row.stats[style.metric];
  const rate = (value: number | undefined) => (value === undefined ? '-' : style.rate(value));
  const { nameWidth, history } = layout;
  const columns: Column<Row>[] = [
    {
      header: 'INTERFACE',
      value: (row) => (nameWidth === undefined ? row.name : truncateDisplay(row.name, nameWidth)),
    },
    { header: 'DIR', value: (row) => row.direction },
  ];
  if (!layout.final) {
    columns.push({
      header: 'NOW',
      // 마지막 카운터에서 사라진 인터페이스는 지금 속도를 모릅니다.
      value: (row) => rate(row.present ? stats(row).rates.at(-1) : undefined),
      align: 'right',
    });
  }
  columns.push(
    { header: 'AVG', value: (row) => rate(averageOf(stats(row))), align: 'right' },
    { header: 'MAX', value: (row) => rate(maximumOf(stats(row))), align: 'right' },
  );
  if (layout.final) {
    columns.push({
      header: 'TOTAL',
      value: (row) => {
        const { total } = stats(row);
        return total === undefined ? '-' : style.total(total);
      },
      align: 'right',
    });
  }
  if (view.errors) {
    columns.push(
      {
        header: 'ERRORS',
        value: (row) => formatProblems(output, row.stats.errors.total),
        align: 'right',
      },
      {
        header: 'DROPS',
        value: (row) => formatProblems(output, row.stats.drops.total),
        align: 'right',
      },
    );
  }
  if (history !== undefined) {
    columns.push({
      header: 'HISTORY',
      value: (row) =>
        renderSparkline(stats(row).rates, ' ', history, {
          floor: 0,
          minimumSpan: style.minimumSpan,
        }),
    });
  }
  return columns;
}

/** 운영체제가 알려주지 않는 값은 '-'이고, 하나라도 있으면 빨간색입니다. */
function formatProblems(output: Output, count: number | undefined): string {
  if (count === undefined) {
    return '-';
  }
  const text = count.toLocaleString('en-US');
  return count > 0 ? output.colors.red(text) : text;
}

/**
 * 줄바꿈되면 제자리 갱신이 깨지므로 터미널 폭에 맞춥니다. 히스토리를 먼저 줄이고,
 * 그래도 넘치면 긴 인터페이스 이름을 자릅니다. 파이프로 보내면 잰 구간을 모두(최대 60칸) 그립니다.
 * 유니코드 막대를 그릴 수 없는 콘솔에서는 ping처럼 히스토리를 뺍니다.
 */
function fitLayout(
  rows: readonly Row[],
  view: View,
  final: boolean,
  samples: number,
  columns: number | undefined,
): Layout {
  if (!view.output.unicode) {
    return { final, history: undefined, nameWidth: undefined };
  }
  if (columns === undefined) {
    return { final, history: Math.min(MAX_HISTORY, Math.max(1, samples)), nameWidth: undefined };
  }
  const without = { final, history: undefined, nameWidth: undefined };
  const fixed = widthOf(renderTable(rows, columnsFor(view, without), view.output.colors));
  // 마지막 칸까지 쓰면 일부 콘솔이 바로 줄을 바꾸므로 한 칸 남깁니다.
  const room = columns - 1 - fixed - GAP_WIDTH;
  if (room >= MIN_HISTORY) {
    return { final, history: Math.min(MAX_HISTORY, room), nameWidth: undefined };
  }
  const longest = Math.max(0, ...rows.map((row) => displayWidth(row.name)));
  const nameWidth = Math.max(MIN_NAME_WIDTH, longest - (MIN_HISTORY - room));
  return { final, history: MIN_HISTORY, nameWidth: nameWidth < longest ? nameWidth : undefined };
}

function widthOf(text: string): number {
  return Math.max(0, ...text.split('\n').map((line) => displayWidth(line)));
}

function emptyHint(view: View): string {
  return view.all
    ? 'No network interfaces were found.'
    : 'No interface has an address. Use --all to see every interface.';
}

function liveFrame(
  state: MeterState,
  shown: readonly InterfaceStats[],
  view: View,
  columns: number | undefined,
): string {
  const { colors } = view.output;
  const every = `every ${view.interval} s`;
  const stop = view.count === undefined ? ' · press Ctrl+C to stop' : '';
  // 속도는 두 번 읽어야 나오므로 첫 구간이 끝날 때까지는 안내만 보여줍니다.
  if (state.samples === 0) {
    return colors.dim(`measuring ${every}${stop}`);
  }
  const progress =
    view.count === undefined ? `sample ${state.samples}` : `sample ${state.samples}/${view.count}`;
  const heading = colors.dim(`${progress} · ${every}${stop}`);
  if (shown.length === 0) {
    return `${heading}\n${colors.dim(emptyHint(view))}`;
  }
  const rows = toRows(shown);
  const layout = fitLayout(rows, view, false, state.samples, columns);
  return `${heading}\n${renderTable(rows, columnsFor(view, layout), colors)}`;
}

/** 멈춘 뒤(또는 파이프로 다 잰 뒤)의 표입니다. 터미널에서는 실시간 표를 지우고 그 자리에 그립니다. */
function printResult(
  state: MeterState,
  shown: readonly InterfaceStats[],
  view: View,
  screen: Screen | undefined,
  columns: number | undefined,
): void {
  const { output } = view;
  if (state.samples === 0) {
    screen?.clear();
    output.summary('stopped before the first sample');
    return;
  }
  if (shown.length === 0) {
    screen?.clear();
    output.hint(emptyHint(view));
  } else {
    const rows = toRows(shown);
    const layout = fitLayout(rows, view, true, state.samples, columns);
    const table = renderTable(rows, columnsFor(view, layout), output.colors);
    if (screen === undefined) {
      output.line(table);
    } else {
      screen.draw(table);
    }
  }
  output.summary(`${plural(state.samples, 'sample')} over ${formatDuration(state.seconds)}`);
  for (const warning of errorWarnings(shown, view.errors)) {
    output.warn(warning);
  }
}

/** 깨진 패킷은 케이블이나 드라이버 문제일 수 있어 옵션이 없어도 알립니다. 드롭은 무해한 이유로도 늘어서 알리지 않습니다. */
function errorWarnings(shown: readonly InterfaceStats[], withColumns: boolean): string[] {
  return shown.flatMap((entry) => {
    const parts: string[] = [];
    const received = entry.rx.errors.total ?? 0;
    const sent = entry.tx.errors.total ?? 0;
    if (received > 0) {
      parts.push(plural(received, 'receive error'));
    }
    if (sent > 0) {
      parts.push(plural(sent, 'send error'));
    }
    if (parts.length === 0) {
      return [];
    }
    const hint = withColumns ? '' : ' (see --errors)';
    return [`${entry.name} had ${parts.join(' and ')} during the measurement${hint}`];
  });
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** JSON의 속도는 --bytes, --packets와 상관없이 초당 비트와 초당 패킷, 양은 바이트와 패킷 수입니다. */
function directionReport(stats: DirectionStats) {
  const bits = (value: number | undefined) => (value === undefined ? null : Math.round(value * 8));
  const packets = (value: number | undefined) => (value === undefined ? null : round(value, 1));
  return {
    bytes: stats.bytes.total ?? null,
    packets: stats.packets.total ?? null,
    errors: stats.errors.total ?? null,
    drops: stats.drops.total ?? null,
    bitsPerSecond: {
      avg: bits(averageOf(stats.bytes)),
      max: bits(maximumOf(stats.bytes)),
      samples: stats.bytes.rates.map((rate) => bits(rate)),
    },
    packetsPerSecond: {
      avg: packets(averageOf(stats.packets)),
      max: packets(maximumOf(stats.packets)),
      samples: stats.packets.rates.map((rate) => packets(rate)),
    },
  };
}

function toReport(state: MeterState, shown: readonly InterfaceStats[], interval: number) {
  return {
    interval,
    samples: state.samples,
    duration: round(state.seconds, 3),
    interfaces: shown.map((entry) => ({
      name: entry.name,
      rx: directionReport(entry.rx),
      tx: directionReport(entry.tx),
    })),
  };
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** 20 s, 1.5 s, 3 min 20 s, 2 h 5 min */
function formatDuration(seconds: number): string {
  if (seconds < 59.95) {
    const rounded = round(seconds, 1);
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} s`;
  }
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes < 60) {
    return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`;
  }
  const hours = Math.floor(minutes / 60);
  const extra = minutes % 60;
  return extra === 0 ? `${hours} h` : `${hours} h ${extra} min`;
}
