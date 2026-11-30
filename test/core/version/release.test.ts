import { afterEach, describe, expect, it } from 'vitest';

import { UserError } from '../../../src/cli/errors';
import { compareVersions, fetchLatestRelease } from '../../../src/core/version/release';
import { type ApiRequest, type JsonRoute, serveApi } from '../../helpers/lookup';

/** GitHub API가 /releases/latest에 답하는 모양에서 쓰는 부분만 남겼습니다. */
const RELEASE = {
  tag_name: 'v1.2.0',
  name: '🚀 :: v1.2.0',
  draft: false,
  prerelease: false,
  published_at: '2026-12-10T09:00:00Z',
  html_url: 'https://github.com/JAEJUN090210/Uranus-NetTools/releases/tag/v1.2.0',
  assets: [{ name: 'SHA256SUMS' }, { name: 'unt-1.2.0-linux-x64.tar.gz' }],
};

let close: (() => Promise<void>) | undefined;

afterEach(async () => {
  await close?.();
  close = undefined;
});

async function fetchFrom(answer: JsonRoute | ((request: ApiRequest) => JsonRoute)) {
  const server = await serveApi(typeof answer === 'function' ? answer : () => answer);
  close = server.close;
  const requested: string[] = [];
  const release = await fetchLatestRelease({
    url: `${server.base}/repos/JAEJUN090210/Uranus-NetTools/releases/latest`,
    signal: new AbortController().signal,
    timeoutMs: 5000,
    onRequest: (url) => {
      requested.push(url);
    },
  });
  return { release, requested, base: server.base };
}

/** fetchFrom이 실패할 때의 메시지입니다. */
async function failure(answer: JsonRoute): Promise<string> {
  const error: unknown = await fetchFrom(answer).catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(UserError);
  return (error as UserError).message;
}

describe('fetchLatestRelease', () => {
  it('reads the version, date, page and files of the latest release', async () => {
    const { release, requested, base } = await fetchFrom({ body: RELEASE });

    expect(release).toEqual({
      version: '1.2.0',
      publishedAt: '2026-12-10T09:00:00Z',
      url: 'https://github.com/JAEJUN090210/Uranus-NetTools/releases/tag/v1.2.0',
      assets: ['SHA256SUMS', 'unt-1.2.0-linux-x64.tar.gz'],
    });
    expect(requested).toEqual([`${base}/repos/JAEJUN090210/Uranus-NetTools/releases/latest`]);
  });

  it('asks for the GitHub JSON format without any credentials', async () => {
    const seen: ApiRequest[] = [];
    await fetchFrom((request) => {
      seen.push(request);
      return { body: RELEASE };
    });

    expect(seen).toHaveLength(1);
    expect(seen[0]?.method).toBe('GET');
    expect(seen[0]?.headers.accept).toBe('application/vnd.github+json');
    expect(seen[0]?.headers['user-agent']).toMatch(/^uranus-nettools\//);
    expect(seen[0]?.headers.authorization).toBeUndefined();
  });

  it('leaves the date out when GitHub gives none', async () => {
    const { release } = await fetchFrom({ body: { ...RELEASE, published_at: null } });

    expect(release.publishedAt).toBeUndefined();
  });

  it('says when the hourly limit runs out and when it is reset', async () => {
    const reset = Math.floor(Date.UTC(2026, 11, 10, 6, 42) / 1000);
    const time = new Date(reset * 1000);
    const clock = [time.getHours(), time.getMinutes()]
      .map((value) => String(value).padStart(2, '0'))
      .join(':');

    const message = await failure({
      status: 403,
      body: { message: 'API rate limit exceeded for 203.0.113.7.' },
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
    });

    // GitHub의 메시지에는 내 IP 주소가 들어 있으므로 그대로 옮기지 않습니다.
    expect(message).toBe(
      `GitHub API rate limit reached for this IP address; try again after ${clock}`,
    );
  });

  it('passes on how long to wait under the secondary limit', async () => {
    const message = await failure({
      status: 429,
      body: { message: 'You have exceeded a secondary rate limit.' },
      headers: { 'retry-after': '30' },
    });

    expect(message).toBe('GitHub API is limiting requests; try again in 30 seconds');
  });

  it('says when nothing has been released', async () => {
    expect(await failure({ status: 404, body: { message: 'Not Found' } })).toBe(
      'no release has been published on GitHub',
    );
  });

  it('includes the reason GitHub gives for other failures', async () => {
    expect(await failure({ status: 500, body: { message: 'Server Error' } })).toBe(
      'GitHub API answered HTTP 500 (Server Error)',
    );
  });

  it.each([
    { case: 'a tag that is not vX.Y.Z', body: { ...RELEASE, tag_name: 'nightly' } },
    { case: 'a page that is not https', body: { ...RELEASE, html_url: 'javascript:alert(1)' } },
    { case: 'no JSON object', body: ['v1.2.0'] },
  ])('refuses $case', async ({ body }) => {
    expect(await failure({ body })).toBe(
      'the GitHub API answered with an unexpected release format',
    );
  });
});

describe('compareVersions', () => {
  it.each([
    { a: '1.2.0', b: '1.1.2', sign: 1 },
    { a: '1.1.2', b: '1.1.2', sign: 0 },
    { a: '1.1.10', b: '1.1.9', sign: 1 },
    { a: '1.0.0', b: '1.10.0', sign: -1 },
    { a: '2.0.0', b: '1.99.99', sign: 1 },
  ])('compares $a with $b', ({ a, b, sign }) => {
    expect(Math.sign(compareVersions(a, b))).toBe(sign);
  });
});
