const BARS = '▁▂▃▄▅▆▇█';

export interface SparklineScale {
  /** 가장 낮은 막대(▁)가 뜻하는 값입니다. 없으면 보이는 값 중 가장 작은 값입니다. */
  readonly floor?: number;
  /** 가장 높은 막대(█)가 floor보다 적어도 이만큼 큰 값을 뜻하게 합니다. 작은 잡음이 꽉 찬 막대로 보이지 않습니다. */
  readonly minimumSpan?: number;
}

/**
 * 값의 변화를 막대 문자 한 줄로 그립니다. 값이 없는 칸(응답 없음)은 lostMarker로 표시합니다.
 * 기본으로는 보이는 값 중 가장 작은 값과 가장 큰 값 사이를 나눠 그립니다.
 */
export function renderSparkline(
  values: readonly (number | undefined)[],
  lostMarker: string,
  maxLength = 60,
  scale: SparklineScale = {},
): string {
  const recent = values.slice(-maxLength);
  const numbers = recent.filter((value) => value !== undefined);
  const min = scale.floor ?? Math.min(...numbers);
  const span = Math.max(Math.max(...numbers) - min, scale.minimumSpan ?? 0);
  return recent
    .map((value) => {
      if (value === undefined) {
        return lostMarker;
      }
      const level = span === 0 ? 0 : Math.round(((value - min) / span) * (BARS.length - 1));
      return BARS.charAt(Math.min(BARS.length - 1, Math.max(0, level)));
    })
    .join('');
}
