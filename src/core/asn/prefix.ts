import { isIP } from 'node:net';

import { expandIpv6 } from '../lookup/reverse-name';

/** BGP로 광고되는 대역입니다. 주소를 정수로 바꿔 두어 포함 관계와 크기를 바로 계산합니다. */
export interface Prefix {
  /** "8.8.8.0/24"처럼 받은 그대로의 표기입니다. */
  readonly text: string;
  readonly family: 4 | 6;
  /** 네트워크 주소입니다. 호스트 부분은 0으로 맞춥니다. */
  readonly network: bigint;
  readonly length: number;
}

export function addressBits(family: 4 | 6): number {
  return family === 4 ? 32 : 128;
}

function toInteger(address: string, family: 4 | 6): bigint {
  if (family === 6) {
    return BigInt(`0x${expandIpv6(address)}`);
  }
  return address.split('.').reduce((value, octet) => (value << 8n) | BigInt(Number(octet)), 0n);
}

/** 길이가 length인 대역의 네트워크 주소입니다. */
export function truncate(network: bigint, family: 4 | 6, length: number): bigint {
  const hostBits = BigInt(addressBits(family) - length);
  return (network >> hostBits) << hostBits;
}

/** "8.8.8.0/24" 같은 CIDR 표기를 읽습니다. 형식이 틀리면 undefined입니다. */
export function parsePrefix(text: string): Prefix | undefined {
  const match = /^([^/\s]+)\/(\d{1,3})$/.exec(text.trim());
  const [, address = '', lengthText = ''] = match ?? [];
  const family = isIP(address);
  const length = Number(lengthText);
  if (match === null || (family !== 4 && family !== 6) || length > addressBits(family)) {
    return undefined;
  }
  return {
    text: text.trim(),
    family,
    network: truncate(toInteger(address, family), family, length),
    length,
  };
}

/**
 * 정수로 바꾼 주소를 다시 글자로 씁니다. IPv6는 RFC 5952 형식(소문자, 가장 긴 0 묶음을 ::로 줄임)입니다.
 * 표기가 하나로 정해지므로 같은 대역인지 글자로 비교할 때 씁니다.
 */
export function formatAddress(value: bigint, family: 4 | 6): string {
  if (family === 4) {
    return [24n, 16n, 8n, 0n].map((shift) => String((value >> shift) & 0xffn)).join('.');
  }
  const groups = Array.from({ length: 8 }, (_unused, index) =>
    Number((value >> BigInt(112 - 16 * index)) & 0xffffn),
  );
  // 0인 묶음이 가장 길게 이어진 곳을 찾습니다. 길이가 같으면 앞쪽을 줄이고, 하나뿐이면 줄이지 않습니다.
  let start = -1;
  let length = 0;
  for (let index = 0; index < groups.length;) {
    let end = index;
    while (groups[end] === 0) {
      end++;
    }
    if (end - index > length) {
      start = index;
      length = end - index;
    }
    index = Math.max(end, index + 1);
  }
  const hex = groups.map((group) => group.toString(16));
  if (length < 2) {
    return hex.join(':');
  }
  return `${hex.slice(0, start).join(':')}::${hex.slice(start + length).join(':')}`;
}

/** outer가 inner를 덮는지 확인합니다. 같은 대역도 덮는 것으로 봅니다. */
export function covers(outer: Prefix, inner: Prefix): boolean {
  return (
    outer.family === inner.family &&
    outer.length <= inner.length &&
    truncate(inner.network, inner.family, outer.length) === outer.network
  );
}

/** IPv4 다음 IPv6, 큰 대역(짧은 길이)부터, 길이가 같으면 주소 순서로 정렬합니다. */
export function compareBySize(a: Prefix, b: Prefix): number {
  if (a.family !== b.family) {
    return a.family - b.family;
  }
  if (a.length !== b.length) {
    return a.length - b.length;
  }
  return a.network < b.network ? -1 : a.network > b.network ? 1 : 0;
}

/** 대역들이 덮는 주소 개수입니다. 겹치는 부분은 한 번만 셉니다. 한 주소 체계의 대역만 넘깁니다. */
export function countAddresses(prefixes: readonly Prefix[]): bigint {
  const ranges = prefixes
    .map((prefix) => ({
      start: prefix.network,
      end: prefix.network + (1n << BigInt(addressBits(prefix.family) - prefix.length)),
    }))
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  let total = 0n;
  let end = -1n;
  for (const range of ranges) {
    if (range.end > end) {
      total += range.end - (range.start > end ? range.start : end);
      end = range.end;
    }
  }
  return total;
}
