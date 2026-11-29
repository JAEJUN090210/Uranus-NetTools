import type { Server } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { runCommand } from '../../src/cli/run';
import type { Runtime } from '../../src/cli/runtime';
import { createTestRuntime, type TestRuntimeOptions } from '../helpers/runtime';
import { closedPort, closeServer, listenLocally } from '../helpers/server';

vi.mock('node:dns/promises', async (importOriginal) =>
  (await import('../helpers/dns')).instantNxdomainModule(importOriginal),
);

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(closeServer));
});

async function openPort(): Promise<number> {
  const { server, port } = await listenLocally();
  servers.push(server);
  return port;
}

async function ping(args: string[], options?: TestRuntimeOptions) {
  const { runtime, stdout, stderr } = createTestRuntime(options);
  const code = await runCommand(['ping', ...args], runtime);
  return { code, stdout: stdout(), stderr: stderr() };
}

describe('unt ping', () => {
  it('is listed under Diagnostics in the help', async () => {
    const { runtime, stdout } = createTestRuntime();

    await runCommand(['--help'], runtime);

    expect(stdout()).toMatch(/Diagnostics:\n\s+ping/);
  });

  it('prints each probe and a summary for a single host', async () => {
    const port = await openPort();

    const { code, stdout } = await ping(['127.0.0.1', '-p', String(port), '-c', '2', '-i', '0.05']);

    expect(code).toBe(0);
    expect(stdout).toContain(`✔ 127.0.0.1 TCP port ${port}`);
    expect(stdout).toMatch(/ {2}seq=1 {2}connected {2}\d+\.\d ms/);
    expect(stdout).toContain('▸ 2 sent, 2 received, 0% loss');
    expect(stdout).toMatch(/min\/avg\/max [\d.]+\/[\d.]+\/[\d.]+ ms {2}jitter [\d.]+ ms {2}p95/);
  });

  it('prints a JSON report', async () => {
    const port = await openPort();

    const { stdout } = await ping(['127.0.0.1', '-p', String(port), '-c', '1', '--json']);
    const report = JSON.parse(stdout) as unknown;

    expect(report).toMatchObject({
      host: '127.0.0.1',
      address: '127.0.0.1',
      mode: 'tcp',
      port,
      probes: [{ seq: 1, time: expect.any(Number) as unknown }],
      stats: { sent: 1, received: 1, loss: 0 },
    });
    expect(report).not.toHaveProperty('mos');
  });

  it('sends 4 probes by default', async () => {
    const port = await openPort();

    const { stdout } = await ping(['127.0.0.1', '-p', String(port), '-i', '0.01']);

    expect(stdout).toContain('4 sent, 4 received');
    expect(stdout).not.toContain('MOS');
  });

  it('exits with 1 when no probe gets a reply', { timeout: 15_000 }, async () => {
    const port = await closedPort();

    const { code, stdout } = await ping([
      '127.0.0.1',
      '-p',
      String(port),
      '-c',
      '1',
      '-W',
      '10000',
    ]);

    expect(code).toBe(1);
    expect(stdout).toContain('✖ seq=1  refused (port closed)');
    expect(stdout).toContain('1 sent, 0 received, 100% loss');
  });

  it('compares several hosts in a table', async () => {
    const port = await openPort();

    const { code, stdout } = await ping([
      '127.0.0.1',
      'localhost',
      'no-such-host.invalid',
      '-4',
      '-p',
      String(port),
      '-c',
      '2',
      '-i',
      '0.05',
    ]);

    expect(code).toBe(1);
    expect(stdout).toMatch(/HOST\s+ADDRESS\s+RECV\s+LOSS\s+AVG\s+JITTER\s+P95\s+HISTORY/);
    expect(stdout).toMatch(/localhost\s+127\.0\.0\.1\s+2\/2\s+0%/);
    expect(stdout).toContain('cannot resolve no-such-host.invalid');
  });

  it.each([
    [['example.com', '-c', '0']],
    [['example.com', '-p', '70000']],
    [['example.com', '-t', '-c', '3']],
    [['example.com', '-4', '-6']],
  ])('rejects invalid options: %j', async (args) => {
    const { code, stderr } = await ping(args);

    expect(code).toBe(1);
    expect(stderr).toContain('error:');
  });

  it('pings localhost with the system ping command', { timeout: 15_000 }, async () => {
    const { code, stdout } = await ping(['127.0.0.1', '-c', '1'], {
      platform: process.platform,
      env: process.env,
    });

    expect(code).toBe(0);
    expect(stdout).toContain('1 sent, 1 received, 0% loss');
  });

  describe('--mos', () => {
    it('is described in the help', async () => {
      const { stdout } = await ping(['--help']);

      expect(stdout).toContain('--mos');
      expect(stdout).toContain('(default: 4, or 20 with --mos)');
    });

    it('adds the score after the response times, then its hints', async () => {
      const port = await openPort();

      const { code, stdout } = await ping([
        '127.0.0.1',
        '-p',
        String(port),
        '--mos',
        '-c',
        '2',
        '-i',
        '0.05',
      ]);

      expect(code).toBe(0);
      expect(stdout).toMatch(
        new RegExp(
          [
            String.raw`p95 [\d.]+ ms`,
            String.raw` {2}\S{2}`,
            String.raw` {2}MOS \d\.\d\d excellent \(R \d+\.\d\)`,
            ' {2}Based on 2 probes; use -c 20 or more for a steadier score\\.',
            ' {2}Estimated from TCP handshake times\\.',
            '$',
          ].join('\n'),
        ),
      );
    });

    it('sends 20 probes unless -c is given', async () => {
      const port = await openPort();

      const { stdout } = await ping(['127.0.0.1', '-p', String(port), '--mos', '-i', '0.01']);

      expect(stdout).toContain('20 sent, 20 received');
      expect(stdout).toMatch(/MOS \d\.\d\d excellent/);
      expect(stdout).not.toContain('Based on');
    });

    it('adds a mos object to the JSON report', async () => {
      const port = await openPort();

      const { stdout } = await ping([
        '127.0.0.1',
        '-p',
        String(port),
        '--mos',
        '-c',
        '2',
        '-i',
        '0.05',
        '--json',
      ]);

      expect(JSON.parse(stdout) as unknown).toMatchObject({
        stats: { sent: 2, received: 2 },
        mos: {
          score: expect.any(Number) as unknown,
          r: expect.any(Number) as unknown,
          rating: 'excellent',
        },
      });
    });

    it('cannot score a host without replies', { timeout: 15_000 }, async () => {
      const port = await closedPort();

      const { code, stdout } = await ping([
        '127.0.0.1',
        '-p',
        String(port),
        '--mos',
        '-c',
        '1',
        '-W',
        '10000',
      ]);

      expect(code).toBe(1);
      expect(stdout).toContain('1 sent, 0 received, 100% loss\n  MOS unavailable (no replies)\n');
      expect(stdout).not.toContain('Based on');
      expect(stdout).not.toContain('Estimated from');
    });

    it('adds a MOS column to the comparison table', async () => {
      const port = await openPort();

      const { stdout } = await ping([
        '127.0.0.1',
        'no-such-host.invalid',
        '-4',
        '-p',
        String(port),
        '--mos',
        '-c',
        '2',
        '-i',
        '0.05',
      ]);

      expect(stdout).toMatch(/P95\s+MOS\s+HISTORY/);
      expect(stdout).toMatch(/^127\.0\.0\.1\s.*\s\d\.\d\d excellent\s/m);
      expect(stdout).toMatch(/^no-such-host\.invalid\s.*\s-$/m);
      expect(stdout).toContain(
        'Based on 2 probes per host; use -c 20 or more for a steadier score.\n' +
          'Estimated from TCP handshake times.\n',
      );
    });

    it('reports null for a host it cannot score in JSON', async () => {
      const port = await openPort();

      const { stdout } = await ping([
        '127.0.0.1',
        'no-such-host.invalid',
        '-4',
        '-p',
        String(port),
        '--mos',
        '-c',
        '1',
        '--json',
      ]);

      expect(JSON.parse(stdout) as unknown).toMatchObject([
        { host: '127.0.0.1', mos: { rating: 'excellent' } },
        { host: 'no-such-host.invalid', mos: null },
      ]);
    });

    it('hides the hints with --quiet but keeps the score', async () => {
      const port = await openPort();

      const { stdout } = await ping([
        '127.0.0.1',
        '-p',
        String(port),
        '--mos',
        '-c',
        '2',
        '-i',
        '0.05',
        '-q',
      ]);

      expect(stdout).toMatch(/MOS \d\.\d\d excellent/);
      expect(stdout).not.toContain('Based on');
      expect(stdout).not.toContain('Estimated from');
    });

    it('explains the calculation with --verbose', async () => {
      const port = await openPort();

      const { stderr } = await ping([
        '127.0.0.1',
        '-p',
        String(port),
        '--mos',
        '-c',
        '2',
        '-i',
        '0.05',
        '--verbose',
      ]);

      expect(stderr).toMatch(
        /debug: MOS for 127\.0\.0\.1: effective latency [\d.]+ ms \(avg [\d.]+ \+ 2 x jitter [\d.]+ \+ 10\), R = 93\.2 - [\d.]+ latency - 0\.0 loss = \d+\.\d\n/,
      );
    });

    it('scores a continuous run when it is stopped', async () => {
      const port = await openPort();
      const controller = new AbortController();
      const { runtime, stdout } = createTestRuntime({ signal: controller.signal });
      const stopAfterThirdProbe: Runtime = {
        ...runtime,
        stdout: {
          ...runtime.stdout,
          write: (text: string) => {
            runtime.stdout.write(text);
            if (text.includes('seq=3')) {
              controller.abort();
            }
          },
        },
      };

      await runCommand(
        ['ping', '127.0.0.1', '-p', String(port), '--mos', '-t', '-i', '0.01'],
        stopAfterThirdProbe,
      );

      expect(stdout()).toContain('3 sent, 3 received');
      expect(stdout()).toMatch(/MOS \d\.\d\d excellent/);
      expect(stdout()).toContain(
        'Based on 3 probes; let it run for 20 or more for a steadier score.',
      );
    });
  });
});
