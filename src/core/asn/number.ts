import { UserError } from '../../cli/errors';

export const MAX_ASN = 4_294_967_295;

/** 공개 인터넷에서 쓰지 않도록 정해진 AS 번호 구간과 그 이유입니다. */
const RESERVED_ASNS: readonly (readonly [first: number, last: number, reason: string])[] = [
  [0, 0, 'reserved (RFC 7607)'],
  [23_456, 23_456, 'AS_TRANS, a stand-in for 4-byte AS numbers (RFC 6793)'],
  [64_496, 64_511, 'reserved for documentation (RFC 5398)'],
  [64_512, 65_534, 'a private AS number (RFC 6996)'],
  [65_535, 65_535, 'reserved (RFC 7300)'],
  [65_536, 65_551, 'reserved for documentation (RFC 5398)'],
  [65_552, 131_071, 'reserved by IANA'],
  [4_200_000_000, 4_294_967_294, 'a private AS number (RFC 6996)'],
  [4_294_967_295, 4_294_967_295, 'reserved (RFC 7300)'],
];

/** "AS15169", "as15169", "15169"을 AS 번호로 읽습니다. AS 번호 형식이 아니면 undefined입니다. */
export function parseAsNumber(input: string): number | undefined {
  const match = /^(?:as)?(\d+)$/i.exec(input.trim());
  if (match === null) {
    return undefined;
  }
  const number = Number(match[1]);
  if (number > MAX_ASN) {
    throw new UserError(`${input} is not a valid AS number`);
  }
  return number;
}

/** 사설·문서용·예약 AS 번호면 그 이유를 돌려줍니다. 이런 번호는 공개 인터넷의 경로에 나오지 않습니다. */
export function describeReservedAsn(asn: number): string | undefined {
  return RESERVED_ASNS.find(([first, last]) => asn >= first && asn <= last)?.[2];
}
