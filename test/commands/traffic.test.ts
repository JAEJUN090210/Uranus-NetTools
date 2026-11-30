import { describe, expect, it } from 'vitest';

import type { CommandGroup } from '../../src/cli/program';
import { runCommand } from '../../src/cli/run';
import { createTrafficCommand, type TrafficServices } from '../../src/commands/traffic';
import type { CounterSnapshot, InterfaceCounters } from '../../src/core/traffic/counters';
import type { CounterReader } from '../../src/core/traffic/reader';
import { displayWidth } from '../../src/ui/width';
import { createTestRuntime } from '../helpers/runtime';

/** eth0은 80 Mbps로 받고 2.5 Mbps로 보내며, 3초째에 받기 오류가 2개 생깁니다. */
function busy(name: string, second: number): InterfaceCounters {
  return {
    name,
    rx: {
      bytes: second * 10_000_000,
      packets: second * 7_000,
      errors: second >= 3 ? 2 : 0,
      drops: 0,
    },
    tx: { bytes: second * 312_500, packets: second * 3_500, errors: 0, drops: 0 },
  };
}

/** 보내기만 3 kbps인 무선 인터페이스입니다. macOS처럼 받기 드롭을 알려주지 않습니다. */
function quiet(name: string, second: number): InterfaceCounters {
  return {
    name,
    rx: { bytes: 0, packets: 0, errors: 0 },
    tx: { bytes: second * 375, packets: second, errors: 0, drops: 0 },
  };
}

function idle(name: string): InterfaceCounters {
  return {
    name,
    rx: { bytes: 0, packets: 0, errors: 0, drops: 0 },
    tx: { bytes: 0, packets: 0, errors: 0, drops: 0 },
  };
}

function linux(second: number): CounterSnapshot {
  return {
    time: second * 1000,
    interfaces: [busy('eth0', second), quiet('wlan0', second), idle('lo'), idle('docker0')],
  };
}

function windows(second: number): CounterSnapshot {
  return {
    time: second * 1000,
    interfaces: [
      busy('Wi-Fi', second),
      idle('Wi-Fi 2'),
      idle('vEthernet (WSL (Hyper-V firewall))'),
    ],
  };
}

interface FakeReader extends CounterReader {
  readonly closed: () => boolean;
}

/** 읽을 때마다 1초 뒤의 카운터를 돌려줍니다. onRead로 n번째 읽기에 끼어들 수 있습니다. */
function fakeReader(
  snapshot: (second: number) => CounterSnapshot,
  onRead?: (index: number) => void,
): FakeReader {
  let reads = 0;
  let closed = false;
  return {
    read: () => {
      const index = reads;
      reads += 1;
      onRead?.(index);
      return Promise.resolve(snapshot(index));
    },
    close: () => {
      closed = true;
    },
    closed: () => closed,
  };
}

function servicesFor(
  reader: CounterReader,
  addressed: readonly string[] = ['eth0', 'wlan0', 'Wi-Fi'],
): TrafficServices {
  return { createReader: () => reader, addressed: () => new Set(addressed) };
}

function groupsWith(services: TrafficServices): readonly CommandGroup[] {
  return [{ heading: 'Local:', commands: [(runtime) => createTrafficCommand(runtime, services)] }];
}

/** 제자리 갱신으로 그린 화면들입니다. 커서를 올려 지우는 코드(ESC[nF ESC[J)로 나눕니다. */
function frames(text: string): string[] {
  return text.split('\u001b[J').map((part, index, parts) => {
    // 다음 화면 앞에 붙은 커서 이동(ESC[nF)을 떼어냅니다.
    const move = index < parts.length - 1 ? part.lastIndexOf('\u001b[') : -1;
    return move === -1 ? part : part.slice(0, move);
  });
}

describe('unt traffic', () => {
  it('is listed under Local in the help', async () => {
    const { runtime, stdout } = createTestRuntime();

    await runCommand(['--help'], runtime);

    expect(stdout()).toMatch(/Local:\n(?:.*\n)*?\s+traffic/);
  });

  it('measures 5 samples and prints one table when not on a terminal', async () => {
    const reader = fakeReader(linux);
    const { runtime, stdout } = createTestRuntime();

    const code = await runCommand(
      ['traffic', '-i', '0.001'],
      runtime,
      groupsWith(servicesFor(reader)),
    );

    expect(code).toBe(0);
    expect(stdout()).toContain('Measuring 5 times, every 0.001 s...');
    expect(stdout()).toMatch(/INTERFACE\s+DIR\s+AVG\s+MAX\s+TOTAL\s+HISTORY\n/);
    expect(stdout()).toMatch(/eth0\s+RX\s+80\.0 Mbps\s+80\.0 Mbps\s+50\.0 MB\s+█████\n/);
    expect(stdout()).toMatch(/\n\s+TX\s+2\.5 Mbps\s+2\.5 Mbps\s+1\.6 MB\s+█████\n/);
    expect(stdout()).toMatch(/wlan0\s+RX\s+0 bps\s+0 bps\s+0 B\s+▁▁▁▁▁\n/);
    expect(stdout()).toMatch(/\n\s+TX\s+3\.0 kbps\s+3\.0 kbps\s+1\.9 kB\s+▁▁▁▁▁\n/);
    expect(stdout()).toContain('▸ 5 samples over 5 s');
    expect(stdout()).not.toContain('NOW');
    expect(stdout()).not.toMatch(/\blo\b|docker0/);
    expect(reader.closed()).toBe(true);
  });

  it('shows loopback and interfaces without an address with --all', async () => {
    const { runtime, stdout } = createTestRuntime();

    await runCommand(
      ['traffic', '-c', '1', '--all'],
      runtime,
      groupsWith(servicesFor(fakeReader(linux))),
    );

    expect(stdout()).toContain('Measuring for 1 s...');
    expect(stdout()).toMatch(/^lo\s+RX/m);
    expect(stdout()).toMatch(/^docker0\s+RX/m);
  });

  it('shows a named interface even without an address', async () => {
    const { runtime, stdout } = createTestRuntime();

    await runCommand(
      ['traffic', 'LO', '-c', '1'],
      runtime,
      groupsWith(servicesFor(fakeReader(linux))),
    );

    expect(stdout()).toMatch(/^lo\s+RX/m);
    expect(stdout()).not.toContain('eth0');
  });

  it('prefers an exact name and otherwise matches part of a name', async () => {
    const run = async (...names: string[]) => {
      const { runtime, stdout } = createTestRuntime();
      await runCommand(
        ['traffic', ...names, '-c', '1'],
        runtime,
        groupsWith(servicesFor(fakeReader(windows))),
      );
      return stdout()
        .split('\n')
        .filter((line) => /\sRX\s/.test(line))
        .map((line) => line.replace(/\s+RX\s.*$/, ''));
    };

    expect(await run('wi-fi')).toEqual(['Wi-Fi']);
    expect(await run('wi')).toEqual(['Wi-Fi', 'Wi-Fi 2']);
    expect(await run('wsl')).toEqual(['vEthernet (WSL (Hyper-V firewall))']);
  });

  it('lists the interfaces when a name matches nothing', async () => {
    const reader = fakeReader(windows);
    const { runtime, stdout, stderr } = createTestRuntime();

    const code = await runCommand(['traffic', 'foo'], runtime, groupsWith(servicesFor(reader)));

    expect(code).toBe(1);
    expect(stderr()).toContain(
      'no interface matches "foo" (available: Wi-Fi, Wi-Fi 2, vEthernet (WSL (Hyper-V firewall)))',
    );
    expect(stdout()).not.toContain('Measuring');
    expect(reader.closed()).toBe(true);
  });

  it('shows bytes per second with --bytes', async () => {
    const { runtime, stdout } = createTestRuntime();

    await runCommand(
      ['traffic', 'eth0', '-c', '2', '--bytes'],
      runtime,
      groupsWith(servicesFor(fakeReader(linux))),
    );

    expect(stdout()).toMatch(/eth0\s+RX\s+10\.0 MB\/s\s+10\.0 MB\/s\s+20\.0 MB/);
  });

  it('shows packets per second with --packets', async () => {
    const { runtime, stdout } = createTestRuntime();

    await runCommand(
      ['traffic', 'eth0', '-c', '5', '-i', '0.001', '--packets'],
      runtime,
      groupsWith(servicesFor(fakeReader(linux))),
    );

    expect(stdout()).toMatch(/eth0\s+RX\s+7\.0k pkt\/s\s+7\.0k pkt\/s\s+35\.0k pkts/);
  });

  it('does not take --bytes and --packets together', async () => {
    const { runtime, stderr } = createTestRuntime();

    const code = await runCommand(
      ['traffic', '--bytes', '--packets'],
      runtime,
      groupsWith(servicesFor(fakeReader(linux))),
    );

    expect(code).toBe(1);
    expect(stderr()).toContain("option '--bytes' cannot be used with option '--packets'");
  });

  it('adds error and drop columns with --errors', async () => {
    const { runtime, stdout, stderr } = createTestRuntime();

    await runCommand(
      ['traffic', '-c', '5', '-i', '0.001', '--errors'],
      runtime,
      groupsWith(servicesFor(fakeReader(linux))),
    );

    expect(stdout()).toMatch(/TOTAL\s+ERRORS\s+DROPS\s+HISTORY/);
    expect(stdout()).toMatch(/eth0\s+RX\s+.*50\.0 MB\s+2\s+0\s+█/);
    // 받기 드롭을 알려주지 않는 시스템은 '-'로 둡니다.
    expect(stdout()).toMatch(/wlan0\s+RX\s+.*0 B\s+0\s+-\s+▁/);
    expect(stderr()).toContain('eth0 had 2 receive errors during the measurement\n');
  });

  it('warns about errors even without --errors', async () => {
    const { runtime, stdout, stderr } = createTestRuntime();

    await runCommand(
      ['traffic', '-i', '0.001'],
      runtime,
      groupsWith(servicesFor(fakeReader(linux))),
    );

    expect(stdout()).not.toContain('ERRORS');
    expect(stderr()).toContain('eth0 had 2 receive errors during the measurement (see --errors)');
  });

  it('prints bit rates, totals and every sample as JSON', async () => {
    const { runtime, stdout } = createTestRuntime();

    await runCommand(
      ['traffic', '-i', '0.001', '--json', '--bytes'],
      runtime,
      groupsWith(servicesFor(fakeReader(linux))),
    );

    const report = JSON.parse(stdout()) as unknown;
    expect(report).toMatchObject({
      interval: 0.001,
      samples: 5,
      duration: 5,
      interfaces: [
        {
          name: 'eth0',
          rx: {
            bytes: 50_000_000,
            packets: 35_000,
            errors: 2,
            drops: 0,
            bitsPerSecond: { avg: 80_000_000, max: 80_000_000 },
            packetsPerSecond: { avg: 7000, max: 7000, samples: [7000, 7000, 7000, 7000, 7000] },
          },
        },
        { name: 'wlan0', rx: { drops: null }, tx: { bitsPerSecond: { avg: 3000 } } },
      ],
    });
  });

  it('redraws the table in place on a terminal and replaces it when done', async () => {
    const { runtime, stdout } = createTestRuntime({
      tty: true,
      columns: 100,
      env: { NO_COLOR: '1' },
    });

    const code = await runCommand(
      ['traffic', '-c', '2', '-i', '0.001'],
      runtime,
      groupsWith(servicesFor(fakeReader(linux))),
    );

    const drawn = frames(stdout());
    expect(code).toBe(0);
    expect(drawn[0]).toBe('measuring every 0.001 s\n');
    expect(drawn[1]).toMatch(
      /^sample 1\/2 · every 0\.001 s\nINTERFACE\s+DIR\s+NOW\s+AVG\s+MAX\s+HISTORY\n/,
    );
    expect(drawn[2]).toMatch(/^sample 2\/2 · every 0\.001 s\n/);
    // 진행 줄, 머리글, 인터페이스 두 개의 RX·TX 네 줄을 지우고 최종 표를 그립니다.
    expect(stdout()).toContain('\u001b[6F\u001b[J');
    expect(drawn[3]).toMatch(/^INTERFACE\s+DIR\s+AVG\s+MAX\s+TOTAL\s+HISTORY\n/);
    expect(drawn[3]).toContain('▸ 2 samples over 2 s');
  });

  it('keeps the table inside a narrow terminal', async () => {
    const { runtime, stdout } = createTestRuntime({
      tty: true,
      columns: 70,
      env: { NO_COLOR: '1' },
    });

    await runCommand(
      ['traffic', 'wsl', '-c', '2', '-i', '0.001'],
      runtime,
      groupsWith(
        servicesFor(
          fakeReader((second) => ({
            time: second * 1000,
            interfaces: [busy('vEthernet (WSL (Hyper-V firewall))', second)],
          })),
        ),
      ),
    );

    const lines = frames(stdout()).flatMap((frame) => frame.split('\n'));
    expect(Math.max(...lines.map((line) => displayWidth(line)))).toBeLessThanOrEqual(69);
    expect(stdout()).toContain('vEthernet (WSL (Hyp…');
  });

  it('stops with the results when Ctrl+C is pressed', async () => {
    const controller = new AbortController();
    const reader = fakeReader(linux, (index) => {
      if (index === 2) {
        controller.abort();
      }
    });
    const { runtime, stdout } = createTestRuntime({
      tty: true,
      columns: 100,
      env: { NO_COLOR: '1' },
      signal: controller.signal,
    });

    const code = await runCommand(
      ['traffic', '-i', '0.001'],
      runtime,
      groupsWith(servicesFor(reader)),
    );

    expect(code).toBe(0);
    expect(stdout()).toContain('measuring every 0.001 s · press Ctrl+C to stop');
    expect(stdout()).toContain('sample 2 · every 0.001 s · press Ctrl+C to stop');
    expect(frames(stdout()).at(-1)).toContain('▸ 2 samples over 2 s');
    expect(reader.closed()).toBe(true);
  });

  it('says so when stopped before the first sample', async () => {
    const controller = new AbortController();
    controller.abort();
    const reader: CounterReader = {
      read: () => Promise.reject(new DOMException('aborted', 'AbortError')),
      close: () => undefined,
    };
    const { runtime, stdout } = createTestRuntime({ signal: controller.signal });

    const code = await runCommand(['traffic'], runtime, groupsWith(servicesFor(reader)));

    expect(code).toBe(0);
    expect(stdout()).toContain('▸ stopped before the first sample');
  });

  it('explains when no interface has an address', async () => {
    const { runtime, stdout } = createTestRuntime();

    await runCommand(
      ['traffic', '-c', '1'],
      runtime,
      groupsWith(servicesFor(fakeReader(linux), [])),
    );

    expect(stdout()).toContain('No interface has an address. Use --all to see every interface.');
    expect(stdout()).toContain('▸ 1 sample over 1 s');
  });

  it('fails when the counters cannot be read', async () => {
    let closed = false;
    const reader: CounterReader = {
      read: () =>
        Promise.reject(
          new Error('PowerShell stopped while reading interface counters (exit code 1)'),
        ),
      close: () => {
        closed = true;
      },
    };
    const { runtime, stderr } = createTestRuntime();

    const code = await runCommand(['traffic'], runtime, groupsWith(servicesFor(reader)));

    expect(code).toBe(1);
    expect(stderr()).toContain('PowerShell stopped while reading interface counters (exit code 1)');
    expect(closed).toBe(true);
  });
});
