import { describe, expect, it } from 'vitest';

import { formatBitRate, formatByteRate, formatBytes, formatCount } from '../../src/ui/units';

describe('formatBitRate', () => {
  it('turns bytes per second into bits per second with SI prefixes', () => {
    expect(formatBitRate(0)).toBe('0 bps');
    expect(formatBitRate(124.9)).toBe('999 bps');
    expect(formatBitRate(125)).toBe('1.0 kbps');
    expect(formatBitRate(10_300_000)).toBe('82.4 Mbps');
    expect(formatBitRate(125_000_000)).toBe('1.0 Gbps');
  });

  it('moves up a prefix when rounding reaches 1000', () => {
    expect(formatBitRate(124_995)).toBe('1.0 Mbps');
  });
});

describe('formatByteRate', () => {
  it('uses bytes per second', () => {
    expect(formatByteRate(155)).toBe('155 B/s');
    expect(formatByteRate(10_300_000)).toBe('10.3 MB/s');
  });
});

describe('formatBytes', () => {
  it('uses SI prefixes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(7_100)).toBe('7.1 kB');
    expect(formatBytes(106_700_000)).toBe('106.7 MB');
  });
});

describe('formatCount', () => {
  it('shortens large numbers', () => {
    expect(formatCount(59)).toBe('59');
    expect(formatCount(999.6)).toBe('1.0k');
    expect(formatCount(7_210)).toBe('7.2k');
    expect(formatCount(1_500_000)).toBe('1.5M');
  });
});
