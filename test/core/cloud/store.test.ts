import { mkdtemp, readFile, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { CloudSource } from '../../../src/core/cloud/sources';
import { type CloudRequest, loadCloudRanges } from '../../../src/core/cloud/store';

/** 테스트용 목록 형식입니다: "대역,서비스,리전" 줄 */
function parse(text: string) {
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const [prefix = '', service = '', region = ''] = line.split(',');
      return {
        prefix,
        services: service === '' ? [] : [service],
        ...(region === '' ? {} : { region }),
      };
    });
}

const plain: CloudSource = {
  id: 'plain',
  provider: 'Plain',
  url: 'https://plain.test/list.txt',
  parse,
};

/** Azure처럼 다운로드 페이지에서 목록 주소를 찾는 곳입니다. */
const paged: CloudSource = {
  id: 'paged',
  provider: 'Paged',
  url: 'https://paged.test/download',
  locate: (page) => /https:\/\/paged\.test\/files\/\w+\.txt/.exec(page)?.[0],
  parse,
};

type Route = (headers: Headers) => Response;

interface Server {
  readonly routes: Record<string, Route>;
  readonly calls: { url: string; headers: Headers }[];
  readonly fetch: typeof fetch;
}

function urlOf(input: string | URL | Request): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}

/** 주소별로 정해진 응답을 돌려주는 가짜 fetch입니다. 없는 주소는 이름을 찾지 못한 것처럼 실패합니다. */
function serve(routes: Record<string, Route>): Server {
  const calls: Server['calls'] = [];
  return {
    routes,
    calls,
    fetch: (input, init) => {
      const url = urlOf(input);
      const headers = new Headers(init?.headers);
      calls.push({ url, headers });
      const route = routes[url];
      if (route === undefined) {
        const cause = Object.assign(new Error(`getaddrinfo ENOTFOUND ${new URL(url).host}`), {
          code: 'ENOTFOUND',
        });
        return Promise.reject(new TypeError('fetch failed', { cause }));
      }
      return Promise.resolve(route(headers));
    },
  };
}

const plainList: Route = () =>
  new Response('192.0.2.0/24,web,r1\n198.51.100.0/24,,r2\n', {
    headers: { etag: '"v1"', 'last-modified': 'Sun, 29 Nov 2026 11:59:16 GMT' },
  });
const pagedPage: Route = () =>
  new Response('<a href="https://paged.test/files/week48.txt">Download</a>');
const pagedList: Route = () => new Response('203.0.113.0/24,api,r3\n');

let directory = '';
const signal = new AbortController().signal;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'unt-clouds-'));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

function load(server: Server, options: Partial<CloudRequest> = {}) {
  const debug: string[] = [];
  let firstDownloads = 0;
  const ranges = loadCloudRanges({
    directory,
    signal,
    timeoutMs: 1000,
    refresh: false,
    sources: [plain, paged],
    fetch: server.fetch,
    onDebug: (message) => {
      debug.push(message);
    },
    onFirstDownload: () => {
      firstDownloads++;
    },
    ...options,
  });
  return { ranges, debug, firstDownloads: () => firstDownloads };
}

function everything(): Server {
  return serve({
    'https://plain.test/list.txt': plainList,
    'https://paged.test/download': pagedPage,
    'https://paged.test/files/week48.txt': pagedList,
  });
}

const file = (id: string) => join(directory, 'clouds', `${id}.tsv`);

/** 캐시 파일을 이틀 전에 확인한 것으로 만듭니다. */
async function age(...ids: string[]) {
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  for (const id of ids) {
    await utimes(file(id), twoDaysAgo, twoDaysAgo);
  }
}

describe('loadCloudRanges', () => {
  it('downloads every list the first time and saves it', async () => {
    const server = everything();
    const { ranges, firstDownloads } = load(server);
    const loaded = await ranges;

    expect(loaded.match('192.0.2.10', 4)).toEqual({
      provider: 'Plain',
      services: ['web'],
      region: 'r1',
      prefix: '192.0.2.0/24',
    });
    expect(loaded.match('203.0.113.5', 4)).toMatchObject({ provider: 'Paged', services: ['api'] });
    expect(loaded.complete).toBe(true);
    expect(loaded.errors).toEqual([]);
    expect(firstDownloads()).toBe(1);
    expect(await readFile(file('plain'), 'utf8')).toBe(
      '# unt cloud ranges v1 {"url":"https://plain.test/list.txt","etag":"\\"v1\\"","lastModified":"Sun, 29 Nov 2026 11:59:16 GMT"}\n' +
        '192.0.2.0/24\tweb\tr1\t\t\n198.51.100.0/24\t\tr2\t\t\n',
    );
  });

  it('reads a cache that is less than a day old without asking the servers', async () => {
    await load(everything()).ranges;
    const offline = serve({});
    const { ranges, firstDownloads } = load(offline);
    const loaded = await ranges;

    expect(offline.calls).toEqual([]);
    expect(loaded.match('198.51.100.1', 4)).toMatchObject({ provider: 'Plain', region: 'r2' });
    expect(firstDownloads()).toBe(0);
  });

  it('asks only for changes once the cache is a day old', async () => {
    await load(everything()).ranges;
    await age('plain', 'paged');
    const server = serve({
      'https://plain.test/list.txt': (headers) =>
        headers.get('if-none-match') === '"v1"'
          ? new Response(null, { status: 304 })
          : plainList(headers),
      'https://paged.test/download': pagedPage,
    });
    const { ranges, debug } = load(server);
    const loaded = await ranges;

    expect(server.calls.map((call) => call.url)).toEqual([
      'https://plain.test/list.txt',
      'https://paged.test/download',
    ]);
    expect(server.calls[0]?.headers.get('if-modified-since')).toBe('Sun, 29 Nov 2026 11:59:16 GMT');
    expect(loaded.match('203.0.113.5', 4)).toMatchObject({ provider: 'Paged' });
    expect(debug).toContain('cloud ranges: checking https://plain.test/list.txt for changes');
    expect(debug).toContain('cloud ranges: Plain has not changed');
    // 확인한 시각을 새로 적어 두어 하루 동안은 다시 묻지 않습니다.
    expect(Date.now() - (await stat(file('plain'))).mtimeMs).toBeLessThan(60_000);
  });

  it('replaces the cache when a list has changed', async () => {
    await load(everything()).ranges;
    await age('plain');
    const server = serve({
      'https://plain.test/list.txt': () => new Response('192.0.2.0/24,cdn,r9\n'),
    });
    const loaded = await load(server).ranges;

    expect(loaded.match('192.0.2.10', 4)).toMatchObject({ services: ['cdn'], region: 'r9' });
    expect(loaded.match('198.51.100.1', 4)).toBeUndefined();
    expect(await readFile(file('plain'), 'utf8')).toContain('192.0.2.0/24\tcdn\tr9');
  });

  it('downloads the file again when the download page links to a new one', async () => {
    await load(everything()).ranges;
    await age('paged');
    const server = serve({
      'https://paged.test/download': () =>
        new Response('<a href="https://paged.test/files/week49.txt">Download</a>'),
      'https://paged.test/files/week49.txt': () => new Response('203.0.113.0/24,new,r4\n'),
    });
    const loaded = await load(server).ranges;

    expect(loaded.match('203.0.113.5', 4)).toMatchObject({ services: ['new'], region: 'r4' });
  });

  it('keeps using the old copy without a warning when an update fails', async () => {
    await load(everything()).ranges;
    await age('plain', 'paged');
    const { ranges, debug } = load(serve({}));
    const loaded = await ranges;

    expect(loaded.complete).toBe(true);
    expect(loaded.errors).toEqual([]);
    expect(loaded.match('192.0.2.10', 4)).toMatchObject({ provider: 'Plain' });
    expect(debug.join('\n')).toMatch(
      /cloud ranges: Plain: cannot reach plain\.test \(ENOTFOUND\); using the copy checked on \d{4}-\d{2}-\d{2}/,
    );
  });

  it('checks fresh lists too with --refresh-clouds and reports a failed update', async () => {
    await load(everything()).ranges;
    const server = serve({ 'https://paged.test/download': pagedPage });
    const loaded = await load(server, { refresh: true }).ranges;

    expect(server.calls.map((call) => call.url)).toContain('https://plain.test/list.txt');
    expect(server.calls[0]?.headers.get('if-none-match')).toBe('"v1"');
    expect(loaded.complete).toBe(true);
    expect(loaded.errors).toEqual([
      expect.stringMatching(
        /^cloud ranges: Plain: cannot reach plain\.test \(ENOTFOUND\) \(kept the copy from \d{4}-\d{2}-\d{2}\)$/,
      ),
    ]);
    expect(loaded.match('192.0.2.10', 4)).toMatchObject({ provider: 'Plain' });
  });

  it('reports a list it could not get and still matches the others', async () => {
    const server = serve({
      'https://plain.test/list.txt': plainList,
      'https://paged.test/download': () => new Response('busy', { status: 503 }),
    });
    const loaded = await load(server).ranges;

    expect(loaded.complete).toBe(false);
    expect(loaded.errors).toEqual(['cloud ranges: Paged: HTTP 503 from paged.test']);
    expect(loaded.match('192.0.2.10', 4)).toMatchObject({ provider: 'Plain' });
  });

  it('reports a download page that no longer links to the list', async () => {
    const server = serve({
      'https://plain.test/list.txt': plainList,
      'https://paged.test/download': () => new Response('<html>moved</html>'),
    });
    const loaded = await load(server).ranges;

    expect(loaded.errors).toEqual([
      'cloud ranges: Paged: paged.test no longer links to the IP range file',
    ]);
  });

  it('treats an answer without any IP range as a failure', async () => {
    const server = serve({
      'https://plain.test/list.txt': () => new Response('<html>Sign in to Wi-Fi</html>'),
      'https://paged.test/download': pagedPage,
      'https://paged.test/files/week48.txt': pagedList,
    });
    const loaded = await load(server).ranges;

    expect(loaded.errors).toEqual([
      'cloud ranges: Plain: no IP ranges in the answer from plain.test',
    ]);
  });

  it('downloads again when the cache file is damaged', async () => {
    await load(everything()).ranges;
    await writeFile(file('plain'), 'garbage');
    const server = everything();
    const loaded = await load(server).ranges;

    expect(server.calls.map((call) => call.url)).toEqual(['https://plain.test/list.txt']);
    expect(loaded.match('192.0.2.10', 4)).toMatchObject({ provider: 'Plain' });
  });

  it('only announces the first download when nothing is cached yet', async () => {
    await load(everything()).ranges;
    await unlink(file('paged'));
    const { ranges, firstDownloads } = load(everything());
    await ranges;

    expect(firstDownloads()).toBe(0);
  });
});
