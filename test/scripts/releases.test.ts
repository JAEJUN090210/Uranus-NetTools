import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  compareVersions,
  downloadVerified,
  fetchBytes,
  fetchChecksums,
  listReleases,
  parseChecksums,
  releasesBefore,
  type Release,
} from '../../scripts/lib/releases';

let server: Server | undefined;
let folder: string | undefined;

afterEach(async () => {
  if (folder !== undefined) {
    rmSync(folder, { recursive: true, force: true });
    folder = undefined;
  }
  const running = server;
  server = undefined;
  if (running !== undefined) {
    await new Promise<void>((resolve) => {
      running.close(() => {
        resolve();
      });
    });
  }
});

interface Reply {
  readonly status?: number;
  readonly body?: string | Buffer;
}

interface Seen {
  readonly url: string;
  readonly authorization: string | undefined;
}

/** 경로마다 정해진 응답을 주는 서버를 엽니다. 응답을 배열로 주면 요청마다 차례로 쓰고 마지막 것을 되풀이합니다. */
async function serve(
  routes: Record<string, Reply | Reply[]>,
): Promise<{ base: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const counts = new Map<string, number>();
  server = createServer((request, response) => {
    const url = request.url ?? '';
    seen.push({ url, authorization: request.headers.authorization });
    const count = counts.get(url) ?? 0;
    counts.set(url, count + 1);
    const route = routes[url];
    const replies =
      route === undefined ? [{ status: 404 }] : Array.isArray(route) ? route : [route];
    const reply = replies[Math.min(count, replies.length - 1)] ?? {};
    response.writeHead(reply.status ?? 200);
    response.end(reply.body ?? '');
  });
  await new Promise<void>((resolve) => {
    server?.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${String(port)}`, seen };
}

function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

describe('compareVersions', () => {
  it.each([
    ['1.0.10', '1.0.9', 1],
    ['2.0.0', '1.99.99', 1],
    ['1.0.1', '1.1.0', -1],
    ['1.2.3', '1.2.3', 0],
  ])('compares %s with %s by number', (a, b, sign) => {
    expect(Math.sign(compareVersions(a, b))).toBe(sign);
  });
});

describe('releasesBefore', () => {
  const release = (version: string): Release => ({ version, assets: [] });

  it('keeps lower versions only, newest first, up to the limit', () => {
    const releases = ['1.0.1', '1.0.10', '1.1.0', '1.0.2', '1.2.0', '1.0.9'].map(release);
    expect(releasesBefore(releases, '1.1.0', 3).map(({ version }) => version)).toEqual([
      '1.0.10',
      '1.0.9',
      '1.0.2',
    ]);
    expect(releasesBefore(releases, '1.1.0')).toHaveLength(4);
    expect(releasesBefore(releases, '1.0.1')).toEqual([]);
  });
});

describe('parseChecksums', () => {
  it('reads text and binary mode lines and skips anything else', () => {
    const a = 'a'.repeat(64);
    const b = 'B'.repeat(64);
    const checksums = parseChecksums(
      `${a}  unt_1.0.1_amd64.deb\r\n${b} *unt-1.0.1-linux-x64.tar.gz\n\nnot a checksum line\n`,
    );
    expect([...checksums]).toEqual([
      ['unt_1.0.1_amd64.deb', a],
      ['unt-1.0.1-linux-x64.tar.gz', 'b'.repeat(64)],
    ]);
  });
});

describe('listReleases', () => {
  const entry = (tag: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    tag_name: tag,
    draft: false,
    prerelease: false,
    assets: [{ name: `unt-${tag.slice(1)}-linux-x64.tar.gz` }, { name: 'SHA256SUMS' }],
    ...extra,
  });

  it('reads every page and keeps published vX.Y.Z releases, newest first', async () => {
    const first = Array.from({ length: 100 }, (_, index) => entry(`v1.0.${String(index)}`));
    const second = [
      entry('v2.0.0'),
      entry('v3.0.0', { draft: true }),
      entry('v2.1.0-beta.1', { prerelease: true }),
      entry('nightly'),
      { tag_name: 'v4.0.0' },
    ];
    const { base, seen } = await serve({
      '/releases?per_page=100&page=1': { body: JSON.stringify(first) },
      '/releases?per_page=100&page=2': { body: JSON.stringify(second) },
    });

    const releases = await listReleases(`${base}/releases`, 'secret');

    expect(releases).toHaveLength(101);
    expect(releases.slice(0, 3).map(({ version }) => version)).toEqual([
      '2.0.0',
      '1.0.99',
      '1.0.98',
    ]);
    expect(releases[0]?.assets).toEqual(['unt-2.0.0-linux-x64.tar.gz', 'SHA256SUMS']);
    expect(seen.map(({ url }) => url)).toEqual([
      '/releases?per_page=100&page=1',
      '/releases?per_page=100&page=2',
    ]);
    expect(seen.every(({ authorization }) => authorization === 'Bearer secret')).toBe(true);
  });

  it('asks without a token when there is none', async () => {
    const { base, seen } = await serve({
      '/releases?per_page=100&page=1': { body: JSON.stringify([entry('v1.0.1')]) },
    });

    expect(await listReleases(`${base}/releases`, '')).toEqual([
      { version: '1.0.1', assets: ['unt-1.0.1-linux-x64.tar.gz', 'SHA256SUMS'] },
    ]);
    expect(seen[0]?.authorization).toBeUndefined();
  });
});

describe('fetchBytes', () => {
  it('gives up at once on a missing file', async () => {
    const { base, seen } = await serve({});

    await expect(fetchBytes(`${base}/missing`)).rejects.toThrow(/missing: HTTP 404/);
    expect(seen).toHaveLength(1);
  });

  it('tries again after a server error', async () => {
    const { base, seen } = await serve({ '/flaky': [{ status: 503 }, { body: 'ok' }] });

    expect((await fetchBytes(`${base}/flaky`)).toString()).toBe('ok');
    expect(seen).toHaveLength(2);
  });
});

describe('downloadVerified', () => {
  it('saves the file only when its checksum matches', async () => {
    const data = Buffer.from('deb package');
    const { base } = await serve({ '/unt.deb': { body: data } });
    folder = mkdtempSync(join(tmpdir(), 'unt-releases-'));
    const path = join(folder, 'unt.deb');

    await expect(downloadVerified(`${base}/unt.deb`, path, sha256('other'))).rejects.toThrow(
      /checksum mismatch/,
    );
    expect(existsSync(path)).toBe(false);

    await downloadVerified(`${base}/unt.deb`, path, sha256(data));
    expect(readFileSync(path)).toEqual(data);
  });
});

describe('fetchChecksums', () => {
  it('reads the SHA256SUMS of a release', async () => {
    const hash = sha256('archive');
    const { base } = await serve({
      '/v1.0.1/SHA256SUMS': { body: `${hash}  unt-1.0.1-macos-arm64.tar.gz\n` },
    });

    expect(await fetchChecksums(`${base}/v1.0.1`)).toEqual(
      new Map([['unt-1.0.1-macos-arm64.tar.gz', hash]]),
    );
  });
});
