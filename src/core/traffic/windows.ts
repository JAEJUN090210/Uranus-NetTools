import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { win32 } from 'node:path';
import { createInterface } from 'node:readline';

import { UserError } from '../../cli/errors';
import { type CounterSnapshot, parseWindowsSample } from './counters';
import type { CounterReader, ReaderOptions } from './reader';

/** PowerShell은 처음 뜰 때 백신 검사 등으로 몇 초 걸리기도 해서 넉넉히 기다립니다. */
const ANSWER_TIMEOUT_MS = 15_000;

/**
 * 표준 입력으로 빈 줄을 받을 때마다 모든 어댑터의 .NET 통계를 JSON 한 줄로 돌려줍니다.
 * 성능 카운터(typeperf)는 이름이 OS 언어로 번역되고 netsh는 IPv4만 세므로 쓰지 않습니다.
 * 이름은 콘솔 코드 페이지(한국어는 CP949)에 상관없이 깨지지 않도록 \uXXXX로 바꿔 보냅니다.
 */
const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$clock = [Diagnostics.Stopwatch]::StartNew()',
  'function Quote([string]$text) {',
  "  $codes = foreach ($char in $text.ToCharArray()) { '\\u{0:x4}' -f [int]$char }",
  "  '\"' + (-join $codes) + '\"'",
  '}',
  'while ($null -ne [Console]::In.ReadLine()) {',
  '  $items = foreach ($nic in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {',
  '    try {',
  '      $s = $nic.GetIPStatistics()',
  `      '{"name":' + (Quote $nic.Name) +`,
  `        ',"rxBytes":' + $s.BytesReceived + ',"txBytes":' + $s.BytesSent +`,
  `        ',"rxPackets":' + ($s.UnicastPacketsReceived + $s.NonUnicastPacketsReceived) +`,
  `        ',"txPackets":' + ($s.UnicastPacketsSent + $s.NonUnicastPacketsSent) +`,
  `        ',"rxErrors":' + $s.IncomingPacketsWithErrors + ',"txErrors":' + $s.OutgoingPacketsWithErrors +`,
  `        ',"rxDrops":' + $s.IncomingPacketsDiscarded + ',"txDrops":' + $s.OutgoingPacketsDiscarded + '}'`,
  '    } catch {}',
  '  }',
  `  [Console]::Out.WriteLine('{"time":' + [long]($clock.Elapsed.Ticks / 10) + ',"interfaces":[' + ($items -join ',') + ']}')`,
  '  [Console]::Out.Flush()',
  '}',
].join('\n');

export interface HelperCommand {
  readonly file: string;
  readonly args: readonly string[];
  /** --verbose에 보여줄 명령입니다. 인코딩된 스크립트 대신 설명을 넣습니다. */
  readonly display: string;
}

/** PATH가 아니라 Windows 폴더의 PowerShell을 바로 실행해서, 현재 폴더에 같은 이름의 파일이 있어도 속지 않습니다. */
export function powerShellCommand(env: NodeJS.ProcessEnv): HelperCommand {
  const root = env.SystemRoot;
  const file =
    root === undefined
      ? 'powershell.exe'
      : win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const options = ['-NoLogo', '-NoProfile', '-NonInteractive'];
  return {
    file,
    args: [...options, '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
    display: `${file} ${options.join(' ')} -EncodedCommand <script reading .NET interface statistics>`,
  };
}

interface Request {
  readonly resolve: (snapshot: CounterSnapshot) => void;
  readonly reject: (error: Error) => void;
  readonly timer: NodeJS.Timeout;
}

/** 오류 메시지는 OS 언어로 나올 수 있어서, 깨지지 않는 ASCII 줄만 메시지에 붙입니다. */
function firstAsciiLine(text: string): string | undefined {
  const line = text
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry !== '');
  return line !== undefined && /^[\x20-\x7e]+$/.test(line) ? line : undefined;
}

/**
 * PowerShell을 한 번 띄워 두고 읽을 때마다 한 줄씩 묻습니다.
 * 매번 새로 띄우면 시작에만 0.3초 넘게 걸리지만, 띄워 둔 프로세스는 50ms 안팎에 답합니다.
 */
export function createPowerShellReader(
  options: ReaderOptions,
  command: HelperCommand = powerShellCommand(options.env),
): CounterReader {
  let child: ChildProcessWithoutNullStreams | undefined;
  let failure: Error | undefined;
  let stderr = '';
  const waiting: Request[] = [];

  const fail = (error: Error) => {
    failure ??= error;
    for (const request of waiting.splice(0)) {
      clearTimeout(request.timer);
      request.reject(failure);
    }
  };

  const start = (): ChildProcessWithoutNullStreams => {
    options.onDebug?.(`running ${command.display}`);
    const started = spawn(command.file, command.args, {
      env: options.env,
      signal: options.signal,
      stdio: 'pipe',
      windowsHide: true,
    });
    started.stdout.setEncoding('latin1');
    started.stderr.setEncoding('latin1');
    started.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    // 프로세스가 먼저 끝나면 표준 입력 쓰기가 실패합니다. 그 이유는 close에서 알립니다.
    started.stdin.on('error', () => undefined);
    createInterface({ input: started.stdout, crlfDelay: Infinity }).on('line', (line) => {
      const request = waiting.shift();
      if (request === undefined) {
        return;
      }
      clearTimeout(request.timer);
      try {
        request.resolve(parseWindowsSample(line));
      } catch (error) {
        request.reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    started.once('error', (error: NodeJS.ErrnoException) => {
      fail(
        error.code === 'ENOENT'
          ? new UserError(
              'PowerShell is needed to read interface counters on Windows, but it was not found',
            )
          : error,
      );
    });
    started.once('close', (code) => {
      const reason = firstAsciiLine(stderr);
      fail(
        new Error(
          `PowerShell stopped while reading interface counters (exit code ${code ?? 'none'})` +
            (reason === undefined ? '' : `: ${reason}`),
        ),
      );
    });
    return started;
  };

  return {
    read() {
      if (failure !== undefined) {
        return Promise.reject(failure);
      }
      const running = (child ??= start());
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          fail(new Error(`PowerShell did not answer within ${ANSWER_TIMEOUT_MS / 1000} seconds`));
          running.kill();
        }, ANSWER_TIMEOUT_MS);
        waiting.push({ resolve, reject, timer });
        running.stdin.write('\n');
      });
    },
    close() {
      fail(new Error('the interface counter reader is closed'));
      if (child?.exitCode === null && child.signalCode === null) {
        child.stdin.end();
        child.kill();
      }
    },
  };
}
