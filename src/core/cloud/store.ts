import { mkdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { UserError } from '../../cli/errors';
import { downloadText, type DownloadOptions } from './download';
import { CloudIndex, type CloudMatch, toLines } from './ranges';
import { CLOUD_SOURCES, type CloudSource } from './sources';

/** 목록을 다시 확인하는 주기입니다. 바뀌지 않은 목록은 다시 받지 않습니다(304). */
export const CLOUD_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** 캐시 파일의 첫 줄입니다. 형식을 바꾸면 숫자를 올려서 예전 파일을 다시 받게 합니다. */
const HEADER = '# unt cloud ranges v1 ';

export interface CloudRequest {
  /** unt의 캐시 폴더입니다. 목록은 그 안의 clouds 폴더에 둡니다. */
  readonly directory: string;
  readonly signal: AbortSignal;
  /** 응답이 이 시간 동안 멈추면 그 목록은 포기합니다. */
  readonly timeoutMs: number;
  /** 하루가 지나지 않았어도 지금 목록이 바뀌었는지 확인합니다. (--refresh-clouds) */
  readonly refresh: boolean;
  /** 캐시가 하나도 없어서 처음으로 모든 목록을 받기 시작할 때 한 번 부릅니다. */
  readonly onFirstDownload?: () => void;
  readonly onDebug?: (message: string) => void;
  /** 테스트에서 바꿔 넣습니다. */
  readonly sources?: readonly CloudSource[];
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

export interface CloudRanges {
  /** 주소가 든 목록을 찾습니다. 어느 목록에도 없으면 undefined입니다. */
  readonly match: (address: string, family: 4 | 6) => CloudMatch | undefined;
  /** 모든 곳의 목록이 있는지입니다. 하나라도 없으면 '목록에 없는 주소'라고 단정할 수 없습니다. */
  readonly complete: boolean;
  /** 사용자에게 알릴 실패입니다. (예: "cloud ranges: Azure: HTTP 503 from download.microsoft.com") */
  readonly errors: readonly string[];
}

export type CloudLoader = (request: CloudRequest) => Promise<CloudRanges>;

interface Validators {
  /** 실제로 받은 목록 주소입니다. Azure는 다운로드 페이지에서 찾은 주소라 바뀌었는지 비교할 때 씁니다. */
  readonly url: string;
  readonly etag?: string;
  readonly lastModified?: string;
}

interface Cached {
  readonly validators: Validators;
  readonly lines: readonly string[];
  /** 마지막으로 목록을 확인한 때입니다. 파일 수정 시각을 씁니다. */
  readonly checkedAt: number;
}

type Loaded =
  | { readonly lines: readonly string[]; readonly error?: string }
  | { readonly lines?: undefined; readonly error: string };

async function readCache(file: string): Promise<Cached | undefined> {
  try {
    const [text, info] = await Promise.all([readFile(file, 'utf8'), stat(file)]);
    const lines = text.split('\n');
    const header = lines.shift() ?? '';
    if (!header.startsWith(HEADER)) {
      return undefined;
    }
    const validators = JSON.parse(header.slice(HEADER.length)) as Validators;
    return { validators, lines: lines.filter((line) => line !== ''), checkedAt: info.mtimeMs };
  } catch {
    // 없거나 깨진 캐시는 없는 것으로 보고 다시 받습니다.
    return undefined;
  }
}

/** 다른 unt가 같은 파일을 읽는 중이어도 반쯤 쓴 파일을 보지 않도록 임시 파일에 쓴 뒤 바꿔 끼웁니다. */
async function writeCache(file: string, validators: Validators, lines: readonly string[]) {
  const temporary = `${file}.${process.pid.toString()}.tmp`;
  try {
    await writeFile(temporary, `${HEADER}${JSON.stringify(validators)}\n${lines.join('\n')}\n`);
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function httpError(status: number, url: string): UserError {
  return new UserError(`HTTP ${status.toString()} from ${new URL(url).host}`);
}

/**
 * 목록을 새로 받습니다. 캐시와 같으면(304, 또는 Azure 페이지가 가리키는 파일이 그대로면) undefined를 돌려줍니다.
 * 받은 목록은 캐시 파일 형식의 줄로 바꿔 돌려줍니다.
 */
async function fetchSource(
  source: CloudSource,
  cached: Cached | undefined,
  options: DownloadOptions,
  onDebug: (message: string) => void,
): Promise<{ validators: Validators; lines: string[] } | undefined> {
  let url = source.url;
  if (source.locate !== undefined) {
    onDebug(`cloud ranges: reading ${url}`);
    const page = await downloadText(url, options);
    if (page.status !== 200) {
      throw httpError(page.status, url);
    }
    const located = source.locate(page.text);
    if (located === undefined) {
      throw new UserError(`${new URL(url).host} no longer links to the IP range file`);
    }
    // 페이지가 가리키는 파일이 지난번과 같으면 목록이 바뀌지 않은 것입니다.
    if (cached?.validators.url === located) {
      return undefined;
    }
    url = located;
  }

  // 지난번과 같은 주소면 바뀌었을 때만 보내 달라고 요청합니다.
  const previous = cached?.validators.url === url ? cached.validators : undefined;
  const headers: Record<string, string> = {};
  if (previous?.etag !== undefined) {
    headers['if-none-match'] = previous.etag;
  }
  if (previous?.lastModified !== undefined) {
    headers['if-modified-since'] = previous.lastModified;
  }
  onDebug(
    Object.keys(headers).length > 0
      ? `cloud ranges: checking ${url} for changes`
      : `cloud ranges: downloading ${url}`,
  );
  const response = await downloadText(url, { ...options, headers });
  if (response.status === 304 && previous !== undefined) {
    return undefined;
  }
  if (response.status !== 200) {
    throw httpError(response.status, url);
  }
  const lines = toLines(source.parse(response.text));
  if (lines.length === 0) {
    throw new UserError(`no IP ranges in the answer from ${new URL(url).host}`);
  }
  return {
    validators: {
      url,
      ...(response.etag === undefined ? {} : { etag: response.etag }),
      ...(response.lastModified === undefined ? {} : { lastModified: response.lastModified }),
    },
    lines,
  };
}

/**
 * 클라우드 공개 IP 목록을 캐시에서 읽고, 하루가 지났으면 바뀌었는지 확인해 새로 받습니다.
 * 목록 하나를 받지 못해도 나머지로 판별합니다. 예전에 받아 둔 목록이 있으면 오래됐더라도 그것을 씁니다.
 */
export const loadCloudRanges: CloudLoader = async (request) => {
  const sources = request.sources ?? CLOUD_SOURCES;
  const now = request.now ?? Date.now;
  const debug = request.onDebug ?? (() => undefined);
  const folder = join(request.directory, 'clouds');
  const files = sources.map((source) => join(folder, `${source.id}.tsv`));
  const caches = await Promise.all(files.map(readCache));
  const download: DownloadOptions = {
    signal: request.signal,
    timeoutMs: request.timeoutMs,
    ...(request.fetch === undefined ? {} : { fetch: request.fetch }),
  };

  const stale = caches.map(
    (cached) =>
      request.refresh || cached === undefined || now() - cached.checkedAt >= CLOUD_CACHE_TTL_MS,
  );
  if (stale.some(Boolean)) {
    if (caches.every((cached) => cached === undefined)) {
      request.onFirstDownload?.();
    }
    await mkdir(folder, { recursive: true }).catch((error: unknown) => {
      debug(`cloud ranges: cannot create ${folder}: ${describe(error)}`);
    });
  }

  const load = async (source: CloudSource, index: number): Promise<Loaded> => {
    const file = files[index] ?? '';
    const cached = caches[index];
    if (cached !== undefined && stale[index] !== true) {
      return { lines: cached.lines };
    }
    try {
      const updated = await fetchSource(source, cached, download, debug);
      if (updated === undefined && cached !== undefined) {
        debug(`cloud ranges: ${source.provider} has not changed`);
        const time = new Date(now());
        await utimes(file, time, time).catch(() => undefined);
        return { lines: cached.lines };
      }
      if (updated === undefined) {
        throw new UserError('the list was not sent');
      }
      await writeCache(file, updated.validators, updated.lines).catch((error: unknown) => {
        debug(`cloud ranges: cannot save ${file}: ${describe(error)}`);
      });
      return { lines: updated.lines };
    } catch (error) {
      if (request.signal.aborted) {
        throw error;
      }
      const reason = `cloud ranges: ${source.provider}: ${describe(error)}`;
      if (cached === undefined) {
        return { error: reason };
      }
      const age = new Date(cached.checkedAt).toISOString().slice(0, 10);
      debug(`${reason}; using the copy checked on ${age}`);
      // --refresh-clouds로 직접 갱신을 요청했으면 실패를 알립니다. 판별에는 예전 목록을 그대로 씁니다.
      return request.refresh
        ? { lines: cached.lines, error: `${reason} (kept the copy from ${age})` }
        : { lines: cached.lines };
    }
  };

  const results = await Promise.all(sources.map(load));
  const index = new CloudIndex();
  sources.forEach((source, position) => {
    const lines = results[position]?.lines;
    if (lines !== undefined) {
      index.add(source, lines);
    }
  });
  return {
    match: (address, family) => index.match(address, family),
    complete: results.every((result) => result.lines !== undefined),
    errors: results.flatMap((result) => (result.error === undefined ? [] : [result.error])),
  };
};
