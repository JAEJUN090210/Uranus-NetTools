import { UserError } from '../../cli/errors';
import { getJson, type HttpOptions, type JsonResponse } from '../lookup/http';

/**
 * 가장 최근의 정식 릴리스를 알려 주는 GitHub API입니다. 초안과 미리 보기(prerelease)는 GitHub가 빼고 답합니다.
 * 인증 없이 부르므로 IP 주소마다 한 시간에 60번까지만 답합니다.
 */
export const LATEST_RELEASE_URL =
  'https://api.github.com/repos/JAEJUN090210/Uranus-NetTools/releases/latest';

export interface LatestRelease {
  /** 태그에서 v를 뗀 X.Y.Z입니다. */
  readonly version: string;
  /** 게시된 시각(ISO 8601)입니다. */
  readonly publishedAt?: string;
  /** 릴리스 노트가 있는 페이지입니다. */
  readonly url: string;
  /** 릴리스에 올라간 파일 이름입니다. */
  readonly assets: readonly string[];
}

export interface ReleaseOptions extends HttpOptions {
  /** 테스트에서 로컬 서버로 바꿉니다. */
  readonly url?: string;
  /** 요청을 보내기 직전에 주소를 알려 줍니다. --verbose 출력에 씁니다. */
  readonly onRequest?: (url: string) => void;
}

/** 가장 최근의 정식 릴리스를 GitHub에 묻습니다. */
export async function fetchLatestRelease(options: ReleaseOptions): Promise<LatestRelease> {
  const url = options.url ?? LATEST_RELEASE_URL;
  options.onRequest?.(url);
  const response = await getJson(url, {
    ...options,
    accept: 'application/vnd.github+json',
  });
  if (response.status !== 200) {
    throw new UserError(failureReason(response));
  }
  const release = parseRelease(response.body);
  if (release === undefined) {
    throw new UserError('the GitHub API answered with an unexpected release format');
  }
  return release;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseRelease(body: unknown): LatestRelease | undefined {
  if (!isRecord(body)) {
    return undefined;
  }
  const version =
    typeof body.tag_name === 'string' ? /^v(\d+\.\d+\.\d+)$/.exec(body.tag_name)?.[1] : undefined;
  const url =
    typeof body.html_url === 'string' && body.html_url.startsWith('https://')
      ? body.html_url
      : undefined;
  if (version === undefined || url === undefined) {
    return undefined;
  }
  const assets = Array.isArray(body.assets)
    ? body.assets.flatMap((asset: unknown) =>
        isRecord(asset) && typeof asset.name === 'string' ? [asset.name] : [],
      )
    : [];
  return {
    version,
    ...(typeof body.published_at === 'string' ? { publishedAt: body.published_at } : {}),
    url,
    assets,
  };
}

/** 응답 머리글의 초 단위 숫자를 읽습니다. 없거나 숫자가 아니면 undefined입니다. */
function seconds(headers: Headers, name: string): number | undefined {
  const value = Number(headers.get(name) ?? Number.NaN);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/** 지금 쓰는 시간대의 24시간제 HH:MM입니다. */
function clockTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function failureReason(response: JsonResponse): string {
  const { status, headers } = response;
  if (status === 403 || status === 429) {
    // 시간당 한도를 다 쓰면 남은 횟수가 0이고, 한도가 다시 차는 시각(유닉스 초)을 알려 줍니다.
    if (headers.get('x-ratelimit-remaining') === '0') {
      const reset = seconds(headers, 'x-ratelimit-reset');
      const when =
        reset === undefined
          ? 'try again later'
          : `try again after ${clockTime(new Date(reset * 1000))}`;
      return `GitHub API rate limit reached for this IP address; ${when}`;
    }
    // 짧은 시간에 너무 많이 부르면 걸리는 2차 제한은 기다릴 시간을 retry-after로 알려 줍니다.
    const retry = seconds(headers, 'retry-after');
    if (retry !== undefined) {
      return `GitHub API is limiting requests; try again in ${retry} seconds`;
    }
  }
  if (status === 404) {
    return 'no release has been published on GitHub';
  }
  const message =
    isRecord(response.body) && typeof response.body.message === 'string'
      ? ` (${response.body.message})`
      : '';
  return `GitHub API answered HTTP ${status}${message}`;
}
