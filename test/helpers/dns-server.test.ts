import { createSocket, type Socket } from 'node:dgram';

import { describe, expect, it } from 'vitest';

import { query } from '../../src/core/dns/client';
import { RECORD_TYPES } from '../../src/core/dns/wire';
import { listenFakeDns, RETRY_PORTS } from './dns-server';

/** UDP 포트 하나를 차지해, 그 번호로는 TCP만 열리고 UDP는 열리지 않게 합니다. */
async function holdUdpPort(): Promise<Socket> {
  const socket = createSocket('udp4');
  await new Promise<void>((resolve) => {
    socket.bind(0, '127.0.0.1', resolve);
  });
  return socket;
}

describe('listenFakeDns', () => {
  it('opens on a random port when UDP cannot use the first one', async () => {
    // Windows CI에서 TCP가 고른 포트가 UDP 예약 범위에 걸렸던 상황을, UDP 포트를 미리 차지해 흉내 냅니다.
    // 운영체제에 포트를 다시 고르게 하면 그 범위 밖의 임시 포트가 나오므로 범위로 구분할 수 있습니다.
    const holder = await holdUdpPort();
    const taken = holder.address().port;
    try {
      const server = await listenFakeDns(
        () => ({
          truncateOverUdp: true,
          answers: [{ name: 'example.com', type: RECORD_TYPES.A, data: '192.0.2.1' }],
        }),
        { port: taken },
      );
      try {
        expect(server.port).not.toBe(taken);
        expect(server.port).toBeGreaterThanOrEqual(RETRY_PORTS.from);
        expect(server.port).toBeLessThan(RETRY_PORTS.to);

        // 잘린 UDP 응답을 받은 뒤 TCP로 다시 물으므로, 새 포트에 UDP와 TCP가 모두 열렸는지 확인됩니다.
        const result = await query('127.0.0.1', 'example.com', RECORD_TYPES.A, {
          timeoutMs: 2000,
          signal: new AbortController().signal,
          port: server.port,
        });
        expect(result.transport).toBe('tcp');
        expect(result.message.answers[0]?.data).toBe('192.0.2.1');
      } finally {
        await server.close();
      }
    } finally {
      await new Promise<void>((resolve) => {
        holder.close(() => {
          resolve();
        });
      });
    }
  });
});
