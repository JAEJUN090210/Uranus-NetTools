import { createSocket, type Socket as UdpSocket } from 'node:dgram';
import { createServer, type Server } from 'node:net';

import {
  buildQuery,
  encodeName,
  parseMessage,
  readName,
  RECORD_TYPES,
} from '../../src/core/dns/wire';

export interface FakeRecord {
  readonly name: string;
  readonly type: number;
  readonly ttl?: number;
  /** 레코드 내용입니다. 이름이 들어가는 타입은 이름을, A/AAAA는 주소를 적습니다. */
  readonly data: string;
}

export interface FakeAnswer {
  readonly answers?: readonly FakeRecord[];
  readonly authorities?: readonly FakeRecord[];
  readonly additionals?: readonly FakeRecord[];
  readonly rcode?: number;
  readonly authoritative?: boolean;
  /** UDP 응답에 잘림 표시를 세워 클라이언트가 TCP로 다시 묻게 만듭니다. */
  readonly truncateOverUdp?: boolean;
}

/** 질의 이름·타입에 따라 어떤 응답을 줄지 정하는 함수입니다. */
export type FakeZone = (name: string, type: number) => FakeAnswer;

function encodeRecord(record: FakeRecord): Buffer {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(record.type, 0);
  head.writeUInt16BE(1, 2); // IN
  head.writeUInt32BE(record.ttl ?? 300, 4);
  const data = encodeRecordData(record);
  head.writeUInt16BE(data.length, 8);
  return Buffer.concat([encodeName(record.name), head, data]);
}

function encodeRecordData(record: FakeRecord): Buffer {
  switch (record.type) {
    case RECORD_TYPES.A:
      return Buffer.from(record.data.split('.').map(Number));
    case RECORD_TYPES.AAAA: {
      const groups = record.data.split(':');
      const bytes = Buffer.alloc(16);
      groups.forEach((group, index) => {
        bytes.writeUInt16BE(Number.parseInt(group || '0', 16), index * 2);
      });
      return bytes;
    }
    case RECORD_TYPES.MX: {
      const [preference = '0', exchange = ''] = record.data.split(' ');
      const head = Buffer.alloc(2);
      head.writeUInt16BE(Number(preference), 0);
      return Buffer.concat([head, encodeName(exchange)]);
    }
    case RECORD_TYPES.TXT: {
      const text = Buffer.from(record.data, 'utf8');
      return Buffer.concat([Buffer.from([text.length]), text]);
    }
    case RECORD_TYPES.SOA: {
      const [primary = '', mailbox = '', ...numbers] = record.data.split(' ');
      const tail = Buffer.alloc(20);
      numbers.slice(0, 5).forEach((value, index) => {
        tail.writeUInt32BE(Number(value), index * 4);
      });
      return Buffer.concat([encodeName(primary), encodeName(mailbox), tail]);
    }
    case RECORD_TYPES.CAA: {
      const [flags = '0', tag = '', ...rest] = record.data.split(' ');
      const value = rest.join(' ').replace(/^"|"$/g, '');
      return Buffer.concat([
        Buffer.from([Number(flags), tag.length]),
        Buffer.from(tag, 'utf8'),
        Buffer.from(value, 'utf8'),
      ]);
    }
    default:
      return Buffer.concat([encodeName(record.data)]);
  }
}

function buildReply(request: Buffer, zone: FakeZone, overTcp: boolean): Buffer {
  const { name, next } = readName(request, 12);
  const type = request.readUInt16BE(next);
  const answer = zone(name, type);
  const truncated = answer.truncateOverUdp === true && !overTcp;

  let flags = 0x8000; // 응답
  if (answer.authoritative === true) {
    flags |= 0x0400;
  }
  if (truncated) {
    flags |= 0x0200;
  }
  flags |= 0x0080; // 재귀 가능
  flags |= answer.rcode ?? 0;

  const sections = truncated
    ? { answers: [], authorities: [], additionals: [] }
    : {
        answers: answer.answers ?? [],
        authorities: answer.authorities ?? [],
        additionals: answer.additionals ?? [],
      };

  const header = Buffer.alloc(12);
  header.writeUInt16BE(request.readUInt16BE(0), 0);
  header.writeUInt16BE(flags, 2);
  header.writeUInt16BE(1, 4);
  header.writeUInt16BE(sections.answers.length, 6);
  header.writeUInt16BE(sections.authorities.length, 8);
  header.writeUInt16BE(sections.additionals.length, 10);

  const question = request.subarray(12, next + 4);
  return Buffer.concat([
    header,
    question,
    ...sections.answers.map(encodeRecord),
    ...sections.authorities.map(encodeRecord),
    ...sections.additionals.map(encodeRecord),
  ]);
}

export interface FakeDnsServer {
  readonly address: string;
  readonly port: number;
  readonly close: () => Promise<void>;
}

export interface FakeDnsOptions {
  /**
   * 처음 열어 볼 포트입니다. 기본값 0이면 운영체제가 고른 TCP 포트를 씁니다.
   * 그 번호로 UDP나 TCP를 열 수 없으면 다른 포트로 엽니다.
   */
  readonly port?: number;
}

/** 처음 시도가 실패했을 때 무작위로 고르는 포트 범위입니다. `to`는 포함하지 않습니다. */
export const RETRY_PORTS = { from: 20000, to: 32768 } as const;

const ATTEMPTS = 25;

/**
 * 127.0.0.1에서 UDP와 TCP로 DNS 질의를 받는 가짜 서버를 엽니다.
 * 실제 DNS 서버 없이 질의 생성과 응답 해석을 함께 확인할 수 있습니다.
 */
export async function listenFakeDns(
  zone: FakeZone,
  options: FakeDnsOptions = {},
): Promise<FakeDnsServer> {
  // UDP와 TCP가 같은 번호를 써야 하는데, Windows에는 프로토콜마다 쓸 수 없는 예약 포트 범위가 있습니다.
  // 처음에는 운영체제가 고른 TCP 포트로 UDP도 열어 봅니다. 그 번호가 UDP 예약 범위에 걸리면
  // 운영체제에 다시 고르게 하지 않고 무작위 번호로 둘 다 엽니다. Windows는 임시 포트를 차례로 내주므로,
  // 다시 고르게 하면 같은 예약 구간의 다음 번호만 받아 25번이 모두 실패할 수 있습니다.
  let lastError: unknown;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      return await bindBoth(zone, attempt === 0 ? (options.port ?? 0) : randomRetryPort());
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('could not open a fake DNS server');
}

/**
 * 다시 시도할 포트를 무작위로 고릅니다. 운영체제가 다른 소켓에 내주는 임시 포트 범위
 * (Linux는 32768부터, Windows·macOS는 기본 49152부터)보다 아래라서 다른 테스트의 연결과도 덜 겹칩니다.
 */
function randomRetryPort(): number {
  return RETRY_PORTS.from + Math.floor(Math.random() * (RETRY_PORTS.to - RETRY_PORTS.from));
}

/** UDP와 TCP를 같은 포트에 엽니다. 하나라도 실패하면 둘 다 닫고 예외를 던집니다. */
async function bindBoth(zone: FakeZone, requested: number): Promise<FakeDnsServer> {
  const udp: UdpSocket = createSocket('udp4');
  udp.on('error', () => undefined);
  udp.on('message', (request, from) => {
    udp.send(buildReply(request, zone, false), from.port, from.address);
  });
  const tcp: Server = createServer((socket) => {
    const chunks: Buffer[] = [];
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      chunks.push(chunk);
      const data = Buffer.concat(chunks);
      if (data.length < 2) {
        return;
      }
      const expected = data.readUInt16BE(0);
      if (data.length < expected + 2) {
        return;
      }
      const reply = buildReply(data.subarray(2, expected + 2), zone, true);
      const length = Buffer.alloc(2);
      length.writeUInt16BE(reply.length, 0);
      socket.write(Buffer.concat([length, reply]));
    });
  });
  tcp.on('error', () => undefined);

  const closeBoth = async () => {
    await new Promise<void>((resolve) => {
      udp.close(() => {
        resolve();
      });
    });
    await new Promise<void>((resolve) => {
      tcp.close(() => {
        resolve();
      });
    });
  };

  try {
    const port = await listenTcp(tcp, requested);
    await bindUdp(udp, port);
    return { address: '127.0.0.1', port, close: closeBoth };
  } catch (error) {
    await closeBoth();
    throw error;
  }
}

/** TCP 서버를 열고 실제 포트를 돌려줍니다. 포트를 0으로 주면 운영체제가 쓸 수 있는 번호를 골라 줍니다. */
function listenTcp(tcp: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    tcp.once('error', reject);
    tcp.listen(port, '127.0.0.1', () => {
      tcp.removeListener('error', reject);
      const address = tcp.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('the fake DNS server has no port'));
        return;
      }
      resolve(address.port);
    });
  });
}

function bindUdp(udp: UdpSocket, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    udp.once('error', reject);
    udp.bind(port, '127.0.0.1', () => {
      udp.removeListener('error', reject);
      resolve();
    });
  });
}

export { buildQuery, parseMessage };
