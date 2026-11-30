const BIT_RATE_UNITS = ['bps', 'kbps', 'Mbps', 'Gbps', 'Tbps'] as const;
const BYTE_RATE_UNITS = ['B/s', 'kB/s', 'MB/s', 'GB/s', 'TB/s'] as const;
const BYTE_UNITS = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'] as const;
const COUNT_SUFFIXES = ['', 'k', 'M', 'G', 'T'] as const;

/**
 * 1000 단위(SI)로 알맞은 단계를 고릅니다. 가장 작은 단계는 정수로, 나머지는 소수 한 자리로 씁니다.
 * 반올림해서 1000이 되면 다음 단계로 올립니다. (999.96 kbps → 1.0 Mbps)
 */
function scale(value: number, steps: number): { readonly amount: string; readonly step: number } {
  const whole = Math.round(value);
  if (whole < 1000) {
    // 0에 아주 가까운 음수가 -0으로 보이지 않게 합니다.
    return { amount: whole === 0 ? '0' : String(whole), step: 0 };
  }
  let scaled = value / 1000;
  let step = 1;
  while (step < steps - 1 && Number(scaled.toFixed(1)) >= 1000) {
    scaled /= 1000;
    step += 1;
  }
  return { amount: scaled.toFixed(1), step };
}

function withUnit(value: number, units: readonly string[]): string {
  const { amount, step } = scale(value, units.length);
  return `${amount} ${units[step] ?? ''}`;
}

/** 초당 바이트를 초당 비트로 씁니다. (82.4 Mbps) */
export function formatBitRate(bytesPerSecond: number): string {
  return withUnit(bytesPerSecond * 8, BIT_RATE_UNITS);
}

/** 초당 바이트입니다. (10.3 MB/s) */
export function formatByteRate(bytesPerSecond: number): string {
  return withUnit(bytesPerSecond, BYTE_RATE_UNITS);
}

/** 바이트 양입니다. (106.7 MB) */
export function formatBytes(bytes: number): string {
  return withUnit(bytes, BYTE_UNITS);
}

/** 단위 없는 수를 짧게 씁니다. (59, 7.2k, 1.5M) */
export function formatCount(value: number): string {
  const { amount, step } = scale(value, COUNT_SUFFIXES.length);
  return `${amount}${COUNT_SUFFIXES[step] ?? ''}`;
}
