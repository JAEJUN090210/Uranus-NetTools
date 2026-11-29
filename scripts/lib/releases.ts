import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

/**
 * GitHub에 게시된 이전 릴리스를 읽는 도구입니다. apt 저장소와 Homebrew tap에 이전 버전을 남길 때 씁니다.
 * 릴리스 목록은 GitHub API로, 파일은 Release 주소에서 받고 각 릴리스의 SHA256SUMS로 검사합니다.
 */

export const REPOSITORY_URL = 'https://github.com/JAEJUN090210/Uranus-NetTools';
const RELEASES_API_URL = 'https://api.github.com/repos/JAEJUN090210/Uranus-NetTools/releases';

/** 한 번 받는 데 쓰는 시간 제한입니다. .deb 하나가 30MB 남짓입니다. */
const TIMEOUT_MS = 120_000;
const ATTEMPTS = 3;
const PAGE_SIZE = 100;

/** 게시된 릴리스 하나입니다. */
export interface Release {
  /** 태그에서 v를 뗀 X.Y.Z입니다. */
  readonly version: string;
  /** Release에 올라간 파일 이름입니다. */
  readonly assets: readonly string[];
}

/** 버전의 Release 파일이 있는 주소입니다. 파일 이름을 붙여서 받습니다. */
export function releaseUrl(version: string): string {
  return `${REPOSITORY_URL}/releases/download/v${version}`;
}

/** X.Y.Z 두 개를 자리마다 숫자로 비교합니다. a가 낮으면 음수, 같으면 0, 높으면 양수입니다. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

/** current보다 낮은 버전의 릴리스를 새 버전부터 limit개까지 고릅니다. */
export function releasesBefore(
  releases: readonly Release[],
  current: string,
  limit = Infinity,
): Release[] {
  return releases
    .filter((release) => compareVersions(release.version, current) < 0)
    .sort((a, b) => compareVersions(b.version, a.version))
    .slice(0, limit);
}

/** sha256sum이 쓴 SHA256SUMS를 파일 이름별 체크섬으로 읽습니다. 바이너리 모드 표시(*)도 받습니다. */
export function parseChecksums(text: string): Map<string, string> {
  const checksums = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      checksums.set(match[2], match[1].toLowerCase());
    }
  }
  return checksums;
}

function errorReason(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  // fetch는 연결 실패를 "fetch failed"로만 알리고 실제 이유는 cause에 담습니다.
  return error.cause instanceof Error ? `${error.message} (${error.cause.message})` : error.message;
}

/** 주소의 내용을 받습니다. 연결이 끊기거나 서버가 5xx로 답하면 잠시 뒤에 다시 시도합니다. */
export async function fetchBytes(
  url: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<Buffer> {
  let reason = '';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    if (attempt > 1) {
      await delay(1000 * (attempt - 1));
    }
    let response: Response;
    try {
      response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.ok) {
        return Buffer.from(await response.arrayBuffer());
      }
    } catch (error) {
      reason = errorReason(error);
      continue;
    }
    await response.body?.cancel();
    reason = `HTTP ${response.status}`;
    // 없는 파일(404) 같은 4xx는 다시 받아도 같습니다.
    if (response.status < 500) {
      break;
    }
  }
  throw new Error(`could not download ${url}: ${reason}`);
}

/** 파일을 받아 체크섬이 맞을 때만 path에 저장합니다. */
export async function downloadVerified(url: string, path: string, sha256: string): Promise<void> {
  const data = await fetchBytes(url);
  const actual = createHash('sha256').update(data).digest('hex');
  if (actual !== sha256) {
    throw new Error(`checksum mismatch for ${url}: expected ${sha256}, got ${actual}`);
  }
  await writeFile(path, data);
}

/** 릴리스 주소(releaseUrl)의 SHA256SUMS를 받아 읽습니다. */
export async function fetchChecksums(baseUrl: string): Promise<Map<string, string>> {
  return parseChecksums((await fetchBytes(`${baseUrl}/SHA256SUMS`)).toString('utf8'));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** GitHub API의 릴리스 하나를 읽습니다. 초안, 시험판, vX.Y.Z가 아닌 태그는 버립니다. */
function toRelease(item: unknown): Release | undefined {
  if (!isRecord(item) || item.draft !== false || item.prerelease !== false) {
    return undefined;
  }
  const version =
    typeof item.tag_name === 'string' ? /^v(\d+\.\d+\.\d+)$/.exec(item.tag_name)?.[1] : undefined;
  if (version === undefined || !Array.isArray(item.assets)) {
    return undefined;
  }
  const assets = item.assets.flatMap((asset: unknown) =>
    isRecord(asset) && typeof asset.name === 'string' ? [asset.name] : [],
  );
  return { version, assets };
}

/**
 * 게시된 릴리스를 새 버전부터 돌려줍니다. GH_TOKEN이나 GITHUB_TOKEN이 있으면 그 토큰으로 묻습니다.
 * 토큰 없이도 되지만 GitHub API는 토큰 없는 요청을 IP마다 한 시간에 60번으로 제한합니다.
 */
export async function listReleases(
  apiUrl = RELEASES_API_URL,
  token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN,
): Promise<Release[]> {
  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
  };
  if (token !== undefined && token !== '') {
    headers.authorization = `Bearer ${token}`;
  }
  const releases: Release[] = [];
  for (let page = 1; ; page += 1) {
    const url = `${apiUrl}?per_page=${PAGE_SIZE}&page=${page}`;
    const items: unknown = JSON.parse((await fetchBytes(url, headers)).toString('utf8'));
    if (!Array.isArray(items)) {
      throw new Error(`unexpected response from ${url}`);
    }
    for (const item of items) {
      const release = toRelease(item);
      if (release !== undefined) {
        releases.push(release);
      }
    }
    if (items.length < PAGE_SIZE) {
      break;
    }
  }
  return releases.sort((a, b) => compareVersions(b.version, a.version));
}
