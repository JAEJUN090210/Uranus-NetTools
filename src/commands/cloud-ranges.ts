import { type Command, Option } from 'commander';

import type { Runtime } from '../cli/runtime';
import { cacheDirectory } from '../core/cache-dir';
import type { CloudLoader, CloudRanges } from '../core/cloud/store';
import type { Output } from '../ui/output';

// ip와 info가 함께 쓰는 클라우드 판별 옵션과 목록 읽기입니다.

export interface CloudOptions {
  readonly timeout: number;
  /** --no-cloud이면 false입니다. */
  readonly cloud: boolean;
  readonly refreshClouds?: boolean;
}

export function addCloudOptions(command: Command): Command {
  return command
    .option('--no-cloud', 'skip cloud detection, so no cloud IP lists are downloaded')
    .addOption(
      new Option(
        '--refresh-clouds',
        'check the cloud IP lists for updates now instead of once a day',
      ).conflicts('cloud'),
    );
}

/** 클라우드 목록을 처음 필요할 때 한 번만 읽습니다. 사설 주소만 조회하면 읽지 않습니다. */
export function createCloudSession(
  runtime: Runtime,
  output: Output,
  loader: CloudLoader,
  options: CloudOptions,
) {
  let pending: Promise<CloudRanges> | undefined;
  const load = () => {
    pending ??= loader({
      directory: cacheDirectory(runtime.env, runtime.platform),
      signal: runtime.signal,
      timeoutMs: options.timeout,
      refresh: options.refreshClouds === true,
      onFirstDownload: () => {
        output.status('Downloading cloud IP ranges (about 8 MB)...');
      },
      onDebug: (message) => {
        output.debug(message);
      },
    }).finally(() => {
      output.clearStatus();
    });
    return pending;
  };
  return {
    /** --no-cloud이면 undefined라서 판별하지 않습니다. */
    load: options.cloud ? load : undefined,
    /** 목록을 읽었다면 받지 못한 목록을 알리는 메시지입니다. 주소마다가 아니라 한 번만 알립니다. */
    errors: async (): Promise<readonly string[]> =>
      pending === undefined ? [] : ((await pending.catch(() => undefined))?.errors ?? []),
  };
}
