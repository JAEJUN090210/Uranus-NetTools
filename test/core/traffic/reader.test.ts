import { describe, expect, it } from 'vitest';

import { createCounterReader } from '../../../src/core/traffic/reader';
import {
  createPowerShellReader,
  type HelperCommand,
  powerShellCommand,
} from '../../../src/core/traffic/windows';

/** PowerShell 대신, 같은 방식으로 표준 입력 한 줄에 한 줄씩 답하는 Node 스크립트를 띄웁니다. */
function fakeHelper(script: string): HelperCommand {
  return { file: process.execPath, args: ['-e', script], display: 'fake helper' };
}

const ANSWERING = `
const readline = require('node:readline');
let count = 0;
readline.createInterface({ input: process.stdin }).on('line', () => {
  count += 1;
  const sample = { time: count * 1e6, interfaces: [{ name: 'eth0', rxBytes: count * 100, txBytes: 0 }] };
  process.stdout.write(JSON.stringify(sample) + '\\n');
});
`;

const ANSWERS_ONCE = `
const readline = require('node:readline');
readline.createInterface({ input: process.stdin }).once('line', () => {
  process.stdout.write('{"time":1000,"interfaces":[]}\\n', () => process.exit(3));
});
`;

const REFUSES = `
process.stderr.write('Method invocation is supported only on core types in this language mode.\\n', () => process.exit(1));
`;

const SILENT = 'setInterval(() => undefined, 1000);';

function reader(command: HelperCommand, signal = new AbortController().signal) {
  return createPowerShellReader({ platform: 'win32', env: process.env, signal }, command);
}

describe('createCounterReader', () => {
  it('reads the counters of this computer', { timeout: 30_000 }, async () => {
    const counters = createCounterReader({
      platform: process.platform,
      env: process.env,
      signal: new AbortController().signal,
    });
    try {
      const first = await counters.read();
      const second = await counters.read();

      expect(first.interfaces.length).toBeGreaterThan(0);
      expect(second.time).toBeGreaterThan(first.time);
      for (const entry of second.interfaces) {
        expect(entry.name).not.toBe('');
        expect(entry.rx.bytes).toBeGreaterThanOrEqual(0);
        expect(entry.tx.bytes).toBeGreaterThanOrEqual(0);
      }
    } finally {
      counters.close();
    }
  });
});

describe('createPowerShellReader', () => {
  it('asks the helper for one sample per read', { timeout: 15_000 }, async () => {
    const counters = reader(fakeHelper(ANSWERING));
    try {
      const first = await counters.read();
      const second = await counters.read();

      expect(first).toEqual({
        time: 1000,
        interfaces: [{ name: 'eth0', rx: { bytes: 100 }, tx: { bytes: 0 } }],
      });
      expect(second.time).toBe(2000);
    } finally {
      counters.close();
    }
  });

  it('fails once the helper has stopped', { timeout: 15_000 }, async () => {
    const counters = reader(fakeHelper(ANSWERS_ONCE));
    try {
      await counters.read();

      await expect(counters.read()).rejects.toThrow(
        'PowerShell stopped while reading interface counters (exit code 3)',
      );
    } finally {
      counters.close();
    }
  });

  it('adds what the helper printed when it is in English', { timeout: 15_000 }, async () => {
    const counters = reader(fakeHelper(REFUSES));
    try {
      await expect(counters.read()).rejects.toThrow(
        '(exit code 1): Method invocation is supported only on core types in this language mode.',
      );
    } finally {
      counters.close();
    }
  });

  it('says so when PowerShell is missing', async () => {
    const counters = reader({ file: 'unt-missing-powershell', args: [], display: 'missing' });
    try {
      await expect(counters.read()).rejects.toThrow('PowerShell is needed');
    } finally {
      counters.close();
    }
  });

  it('stops waiting when cancelled', { timeout: 15_000 }, async () => {
    const controller = new AbortController();
    const counters = reader(fakeHelper(SILENT), controller.signal);
    try {
      const pending = counters.read();
      setTimeout(() => {
        controller.abort();
      }, 100);

      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      counters.close();
    }
  });

  it('refuses to read after it is closed', { timeout: 15_000 }, async () => {
    const counters = reader(fakeHelper(ANSWERING));
    await counters.read();
    counters.close();

    await expect(counters.read()).rejects.toThrow('closed');
  });
});

describe('powerShellCommand', () => {
  it('runs the PowerShell in the Windows folder with an encoded script', () => {
    const command = powerShellCommand({ SystemRoot: 'C:\\Windows' });
    const script = Buffer.from(command.args.at(-1) ?? '', 'base64').toString('utf16le');

    expect(command.file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(command.args.slice(0, -1)).toEqual([
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
    ]);
    expect(script).toContain('GetIPStatistics()');
    expect(script).toContain(String.raw`'\u{0:x4}' -f [int]$char`);
    expect(command.display).not.toContain(command.args.at(-1));
  });

  it('falls back to the PATH without SystemRoot', () => {
    expect(powerShellCommand({}).file).toBe('powershell.exe');
  });
});
