import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { UserError } from '../../../src/cli/errors';
import { downloadText } from '../../../src/core/cloud/download';

const signal = new AbortController().signal;
let server: Server | undefined;

/** 머리글과 본문 일부만 보내고 멈추는 서버를 엽니다. 받는 도중 끊긴 연결을 흉내 냅니다. */
async function serveStalled(sendHeaders: boolean): Promise<string> {
  server = createServer((_request, response) => {
    if (sendHeaders) {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.write('3.34.0.0/15\n');
    }
  });
  await new Promise<void>((resolve) => {
    server?.listen(0, '127.0.0.1', resolve);
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port.toString()}/list`;
}

afterEach(async () => {
  const running = server;
  server = undefined;
  if (running !== undefined) {
    running.closeAllConnections();
    await new Promise<void>((resolve) => {
      running.close(() => {
        resolve();
      });
    });
  }
});

describe('downloadText', () => {
  it('returns the text with the headers that tell whether it changed later', async () => {
    let sent: Headers | undefined;
    const download = await downloadText('https://lists.test/ranges.json', {
      signal,
      timeoutMs: 1000,
      headers: { 'if-none-match': '"v1"' },
      fetch: (_url, init) => {
        sent = new Headers(init?.headers);
        return Promise.resolve(
          new Response('{"prefixes":[]}', {
            headers: { etag: '"v2"', 'last-modified': 'Sun, 29 Nov 2026 11:59:16 GMT' },
          }),
        );
      },
    });

    expect(download).toEqual({
      status: 200,
      text: '{"prefixes":[]}',
      etag: '"v2"',
      lastModified: 'Sun, 29 Nov 2026 11:59:16 GMT',
    });
    expect(sent?.get('if-none-match')).toBe('"v1"');
    expect(sent?.get('user-agent')).toMatch(/^uranus-nettools\//);
  });

  it('returns the status without a body for 304 and errors', async () => {
    const answer = (status: number) =>
      downloadText('https://lists.test/ranges.json', {
        signal,
        timeoutMs: 1000,
        fetch: () => Promise.resolve(new Response(null, { status })),
      });

    expect(await answer(304)).toEqual({ status: 304, text: '' });
    expect(await answer(503)).toEqual({ status: 503, text: '' });
  });

  it('gives up when the server stops sending in the middle', async () => {
    const url = await serveStalled(true);

    await expect(downloadText(url, { signal, timeoutMs: 200 })).rejects.toThrow(
      /^127\.0\.0\.1:\d+ did not answer within 200 ms$/,
    );
  });

  it('gives up when the server never answers', async () => {
    const url = await serveStalled(false);

    await expect(downloadText(url, { signal, timeoutMs: 200 })).rejects.toBeInstanceOf(UserError);
  });

  it('stops reading a body that is too large', async () => {
    await expect(
      downloadText('https://lists.test/ranges.json', {
        signal,
        timeoutMs: 1000,
        maxBytes: 1024,
        fetch: () => Promise.resolve(new Response('x'.repeat(4096))),
      }),
    ).rejects.toThrow('lists.test sent more than 1024 bytes');
  });

  it('passes Ctrl+C through as an abort', async () => {
    const url = await serveStalled(true);
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort();
    }, 50);

    await expect(
      downloadText(url, { signal: controller.signal, timeoutMs: 5000 }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
});
