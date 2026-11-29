import { describe, expect, it } from 'vitest';

import { describeReservedAsn, parseAsNumber } from '../../../src/core/asn/number';

describe('parseAsNumber', () => {
  it.each([
    ['AS15169', 15169],
    ['as15169', 15169],
    ['15169', 15169],
    [' AS4766 ', 4766],
    ['4294967295', 4_294_967_295],
  ])('%s → %d', (input, asn) => {
    expect(parseAsNumber(input)).toBe(asn);
  });

  it('leaves addresses and names alone', () => {
    expect(parseAsNumber('8.8.8.8')).toBeUndefined();
    expect(parseAsNumber('google.com')).toBeUndefined();
    expect(parseAsNumber('AS')).toBeUndefined();
  });

  it('rejects numbers past the 32-bit range', () => {
    expect(() => parseAsNumber('AS4294967296')).toThrow('AS4294967296 is not a valid AS number');
  });
});

describe('describeReservedAsn', () => {
  it.each([
    [0, 'reserved (RFC 7607)'],
    [23_456, 'AS_TRANS, a stand-in for 4-byte AS numbers (RFC 6793)'],
    [64_496, 'reserved for documentation (RFC 5398)'],
    [64_512, 'a private AS number (RFC 6996)'],
    [65_534, 'a private AS number (RFC 6996)'],
    [65_535, 'reserved (RFC 7300)'],
    [65_551, 'reserved for documentation (RFC 5398)'],
    [131_071, 'reserved by IANA'],
    [4_200_000_000, 'a private AS number (RFC 6996)'],
    [4_294_967_295, 'reserved (RFC 7300)'],
  ])('AS%d is %s', (asn, reason) => {
    expect(describeReservedAsn(asn)).toBe(reason);
  });

  it('accepts public AS numbers', () => {
    for (const asn of [1, 15169, 64_495, 131_072, 4_199_999_999]) {
      expect(describeReservedAsn(asn)).toBeUndefined();
    }
  });
});
