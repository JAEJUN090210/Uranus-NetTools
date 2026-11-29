import { describe, expect, it } from 'vitest';

import {
  compareBySize,
  countAddresses,
  covers,
  type Prefix,
  parsePrefix,
} from '../../../src/core/asn/prefix';

function prefix(text: string): Prefix {
  const parsed = parsePrefix(text);
  if (parsed === undefined) {
    throw new Error(`not a prefix: ${text}`);
  }
  return parsed;
}

describe('parsePrefix', () => {
  it('reads IPv4 and IPv6 prefixes', () => {
    expect(parsePrefix('8.8.8.0/24')).toEqual({
      text: '8.8.8.0/24',
      family: 4,
      network: 0x08080800n,
      length: 24,
    });
    expect(parsePrefix('2001:4860::/32')).toEqual({
      text: '2001:4860::/32',
      family: 6,
      network: 0x20014860n << 96n,
      length: 32,
    });
  });

  it('clears the host part of the address', () => {
    expect(prefix('8.8.8.8/24').network).toBe(prefix('8.8.8.0/24').network);
  });

  it.each(['8.8.8.0', '8.8.8.0/33', '2001:db8::/129', 'example/24', '8.8.8.0/24/1', '/24'])(
    'rejects %s',
    (text) => {
      expect(parsePrefix(text)).toBeUndefined();
    },
  );
});

describe('covers', () => {
  it('is true for the same prefix and for wider ones', () => {
    expect(covers(prefix('8.8.8.0/24'), prefix('8.8.8.0/24'))).toBe(true);
    expect(covers(prefix('8.8.0.0/16'), prefix('8.8.8.0/24'))).toBe(true);
    expect(covers(prefix('2001:4860::/32'), prefix('2001:4860:4860::/48'))).toBe(true);
  });

  it('is false for narrower, separate or other-family prefixes', () => {
    expect(covers(prefix('8.8.8.0/24'), prefix('8.8.0.0/16'))).toBe(false);
    expect(covers(prefix('8.8.4.0/24'), prefix('8.8.8.0/24'))).toBe(false);
    expect(covers(prefix('0.0.0.0/0'), prefix('2001:4860::/32'))).toBe(false);
  });
});

describe('compareBySize', () => {
  it('puts IPv4 first, then wider prefixes, then lower addresses', () => {
    const sorted = ['2001:4860::/32', '8.8.8.0/24', '34.0.0.0/15', '8.8.4.0/24', '2600::/31']
      .map(prefix)
      .sort(compareBySize)
      .map((entry) => entry.text);

    expect(sorted).toEqual([
      '34.0.0.0/15',
      '8.8.4.0/24',
      '8.8.8.0/24',
      '2600::/31',
      '2001:4860::/32',
    ]);
  });
});

describe('countAddresses', () => {
  it('counts overlapping prefixes once', () => {
    const prefixes = ['8.8.0.0/16', '8.8.8.0/24', '8.8.4.0/22', '9.9.9.0/24'].map(prefix);

    expect(countAddresses(prefixes)).toBe(65_536n + 256n);
  });

  it('counts IPv6 space that can be turned into /48 blocks', () => {
    const prefixes = ['2001:db8::/32', '2001:db8:1::/48', '2001:db9::/47'].map(prefix);

    expect(countAddresses(prefixes) >> 80n).toBe(65_536n + 2n);
  });

  it('is zero for no prefixes', () => {
    expect(countAddresses([])).toBe(0n);
  });
});
