import { readFile } from 'node:fs/promises';

import { UserError } from '../../cli/errors';
import { runProcess } from '../process';
import { isCommandNotFound } from '../stream';
import { type CounterSnapshot, parseNetstatInterfaces, parseProcNetDev } from './counters';
import { createPowerShellReader } from './windows';

export interface CounterReader {
  /** 모든 인터페이스의 누적 카운터를 한 번 읽습니다. */
  read(): Promise<CounterSnapshot>;
  /** 띄워 둔 도우미 프로세스가 있으면 끝냅니다. */
  close(): void;
}

export interface ReaderOptions {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  /** abort되면 읽던 것을 멈추고 AbortError로 거부합니다. */
  readonly signal: AbortSignal;
  /** 무엇을 읽거나 실행하는지 알려줍니다. 처음 한 번만 부릅니다. (--verbose) */
  readonly onDebug?: (message: string) => void;
}

const PROC_NET_DEV = '/proc/net/dev';
const NETSTAT_ARGS = ['-ibnd'] as const;
const NETSTAT_TIMEOUT_MS = 10_000;
/** netstat -i가 바이트 열(-b)을 주는 BSD 계열입니다. */
const BSD_PLATFORMS: ReadonlySet<NodeJS.Platform> = new Set([
  'darwin',
  'freebsd',
  'openbsd',
  'netbsd',
]);

/**
 * 운영체제에 맞는 방법으로 인터페이스별 카운터를 읽는 reader를 만듭니다.
 * Node는 이 값을 알려주지 않아서 Linux는 /proc/net/dev, macOS는 netstat, Windows는 PowerShell을 씁니다.
 */
export function createCounterReader(options: ReaderOptions): CounterReader {
  if (options.platform === 'win32') {
    return createPowerShellReader(options);
  }
  if (BSD_PLATFORMS.has(options.platform)) {
    return createNetstatReader(options);
  }
  return createProcReader(options);
}

function once(action: () => void): () => void {
  let done = false;
  return () => {
    if (!done) {
      done = true;
      action();
    }
  };
}

function createProcReader(options: ReaderOptions): CounterReader {
  const announce = once(() => options.onDebug?.(`reading ${PROC_NET_DEV}`));
  return {
    async read() {
      announce();
      let text: string;
      try {
        text = await readFile(PROC_NET_DEV, { encoding: 'utf8', signal: options.signal });
      } catch (error) {
        if (isCommandNotFound(error)) {
          throw new UserError(
            `this system has no ${PROC_NET_DEV}, so interface counters can't be read`,
          );
        }
        throw error;
      }
      return { time: performance.now(), interfaces: parseProcNetDev(text) };
    },
    close: () => undefined,
  };
}

function createNetstatReader(options: ReaderOptions): CounterReader {
  const commandLine = `netstat ${NETSTAT_ARGS.join(' ')}`;
  const announce = once(() => options.onDebug?.(`running ${commandLine}`));
  return {
    async read() {
      announce();
      const startedAt = performance.now();
      let result: Awaited<ReturnType<typeof runProcess>>;
      try {
        result = await runProcess('netstat', NETSTAT_ARGS, {
          timeout: NETSTAT_TIMEOUT_MS,
          signal: options.signal,
          env: options.env,
        });
      } catch (error) {
        if (isCommandNotFound(error)) {
          throw new UserError('netstat is needed to read interface counters, but it was not found');
        }
        throw error;
      }
      const interfaces = parseNetstatInterfaces(result.stdout);
      if (interfaces.length === 0) {
        throw new Error(
          result.exitCode === null
            ? `${commandLine} did not finish in time`
            : `${commandLine} printed no interface counters`,
        );
      }
      // netstat이 실행되는 동안 언제 카운터를 읽었는지 모르므로 실행 시간의 가운데를 읽은 시각으로 봅니다.
      return { time: (startedAt + performance.now()) / 2, interfaces };
    },
    close: () => undefined,
  };
}
