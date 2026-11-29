import { createServer as createHttpServer, type IncomingHttpHeaders } from 'node:http';
import { type AddressInfo, createServer as createTcpServer } from 'node:net';

export interface JsonRoute {
  readonly status?: number;
  readonly body: unknown;
  /** 더 보낼 응답 머리글입니다. (요청 제한 정보 등) */
  readonly headers?: Readonly<Record<string, string>>;
}

/** 경로별로 정해진 JSON을 돌려주는 로컬 HTTP 서버를 엽니다. RDAP 서버를 흉내 낼 때 씁니다. */
export async function serveJson(routes: (base: string) => Record<string, JsonRoute>) {
  let table: Record<string, JsonRoute> = {};
  const server = createHttpServer((request, response) => {
    const route = table[request.url ?? ''];
    response.writeHead(route?.status ?? (route === undefined ? 404 : 200), {
      'content-type': 'application/rdap+json',
      ...route?.headers,
    });
    response.end(JSON.stringify(route?.body ?? { errorCode: 404 }));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  table = routes(base);
  return {
    base,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

export interface ApiRequest {
  readonly method: string;
  readonly url: URL;
  readonly body: string;
  readonly headers: IncomingHttpHeaders;
}

/**
 * 요청마다 handler가 고른 JSON으로 답하는 로컬 HTTP 서버를 엽니다.
 * 질의 문자열이나 POST 본문을 보고 답하는 API(RIPEstat, GraphQL)를 흉내 낼 때 씁니다.
 */
export async function serveApi(handler: (request: ApiRequest) => JsonRoute | Promise<JsonRoute>) {
  const server = createHttpServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      Promise.resolve(
        handler({ method: request.method ?? 'GET', url, body, headers: request.headers }),
      )
        .then((route) => {
          response.writeHead(route.status ?? 200, {
            'content-type': 'application/json',
            ...route.headers,
          });
          response.end(JSON.stringify(route.body));
        })
        .catch(() => {
          response.destroy();
        });
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** 질의에 따라 정해진 텍스트로 답하는 로컬 WHOIS 서버를 엽니다. */
export async function serveWhois(answer: (query: string) => string | Uint8Array) {
  const server = createTcpServer((socket) => {
    let received = '';
    socket.on('data', (chunk) => {
      received += chunk.toString();
      if (received.includes('\n')) {
        socket.end(answer(received.trim()));
      }
    });
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}
