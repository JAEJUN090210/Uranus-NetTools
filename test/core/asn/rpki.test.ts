import { describe, expect, it } from 'vitest';

import { parsePrefix, type Prefix } from '../../../src/core/asn/prefix';
import { createOwnRoaValidator, type Roa } from '../../../src/core/asn/rpki';

function prefix(text: string): Prefix {
  const parsed = parsePrefix(text);
  if (parsed === undefined) {
    throw new Error(`not a prefix: ${text}`);
  }
  return parsed;
}

function roa(asn: number, text: string, maxLength: number): Roa {
  return { asn, prefix: prefix(text), maxLength };
}

describe('createOwnRoaValidator', () => {
  const validate = createOwnRoaValidator(15169, [
    roa(15169, '8.8.8.0/24', 24),
    roa(15169, '34.0.0.0/15', 20),
    roa(15169, '152.65.252.0/22', 22),
    roa(15169, '2001:4860::/32', 48),
    roa(13335, '1.1.1.0/24', 24),
  ]);

  it('is valid when a ROA of the AS covers the prefix within its max length', () => {
    expect(validate(prefix('8.8.8.0/24'))).toBe('valid');
    expect(validate(prefix('34.1.16.0/20'))).toBe('valid');
    expect(validate(prefix('2001:4860:4860::/48'))).toBe('valid');
  });

  it('is invalid when the ROAs of the AS cover the prefix but are shorter', () => {
    expect(validate(prefix('152.65.252.0/24'))).toBe('invalid');
    expect(validate(prefix('34.1.16.0/24'))).toBe('invalid');
  });

  it('cannot tell when no ROA of the AS covers the prefix', () => {
    expect(validate(prefix('8.8.4.0/24'))).toBeUndefined();
    // 다른 AS의 ROA는 무시합니다. 이 대역이 invalid인지는 RIPEstat에 물어야 압니다.
    expect(validate(prefix('1.1.1.0/24'))).toBeUndefined();
  });

  it('is valid when any of several covering ROAs allows the length', () => {
    const several = createOwnRoaValidator(4766, [
      roa(4766, '211.192.0.0/13', 13),
      roa(4766, '211.192.0.0/16', 24),
    ]);

    expect(several(prefix('211.192.1.0/24'))).toBe('valid');
    expect(several(prefix('211.193.1.0/24'))).toBe('invalid');
  });
});
