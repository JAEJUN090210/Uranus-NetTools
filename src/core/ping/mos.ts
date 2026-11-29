import { type PingStats, round } from './stats';

/** ITU-T G.109의 R 경계(90/80/70/60)를 MOS 평가 척도의 단어로 나타낸 등급입니다. */
export type MosRating = 'excellent' | 'good' | 'fair' | 'poor' | 'bad';

export interface MosEstimate {
  /** 1~4.5 사이의 MOS입니다. */
  readonly score: number;
  /** E-모델의 전송 등급 R(0~100)입니다. */
  readonly r: number;
  readonly rating: MosRating;
}

/** 점수를 낸 과정입니다. --verbose로 보여줍니다. */
export interface MosCalculation {
  readonly estimate: MosEstimate;
  /** 계산에 쓴 평균 왕복 시간(ms)입니다. */
  readonly latency: number;
  /** 계산에 쓴 지터(ms)입니다. 응답이 하나뿐이라 잴 수 없으면 0입니다. */
  readonly jitter: number;
  /** 평균 왕복 시간 + 지터 가중치 × 지터 + 코덱 지연입니다. */
  readonly effectiveLatency: number;
  readonly latencyPenalty: number;
  readonly lossPenalty: number;
  /** 0 아래를 자르기 전의 R입니다. */
  readonly rawR: number;
}

/** 손상이 없을 때 G.107 기본값으로 계산한 R입니다. */
export const DEFAULT_R = 93.2;
/** 지터 버퍼가 지터의 두 배만큼 지연을 더한다고 봅니다. */
export const JITTER_WEIGHT = 2;
export const CODEC_DELAY_MS = 10;
const LOSS_PENALTY_PER_PERCENT = 2.5;

const RATINGS: readonly (readonly [minimumR: number, rating: MosRating])[] = [
  [90, 'excellent'],
  [80, 'good'],
  [70, 'fair'],
  [60, 'poor'],
];

/**
 * ping 통계로 통화 품질(MOS)을 추정합니다. 응답이 없어 지연을 모르면 undefined입니다.
 * 모니터링 도구들이 널리 쓰는 E-모델(ITU-T G.107) 간략식이며, 왕복 시간을 그대로 지연으로 씁니다.
 */
export function calculateMos(stats: PingStats): MosCalculation | undefined {
  const latency = stats.avg;
  if (latency === undefined) {
    return undefined;
  }
  const jitter = stats.jitter ?? 0;
  const effectiveLatency = latency + JITTER_WEIGHT * jitter + CODEC_DELAY_MS;
  // 160 ms부터는 지연이 체감 품질을 훨씬 빠르게 떨어뜨립니다.
  const latencyPenalty =
    effectiveLatency < 160 ? effectiveLatency / 40 : (effectiveLatency - 120) / 10;
  const lossPenalty = LOSS_PENALTY_PER_PERCENT * stats.loss;
  const rawR = DEFAULT_R - latencyPenalty - lossPenalty;
  // 화면에 보이는 R과 점수·등급이 어긋나지 않게 반올림한 R로 계산합니다.
  const r = round(Math.max(rawR, 0), 1);
  return {
    estimate: { score: round(rToMos(r), 2), r, rating: rateR(r) },
    latency,
    jitter,
    effectiveLatency,
    latencyPenalty,
    lossPenalty,
    rawR,
  };
}

/** R을 MOS로 바꾸는 ITU-T G.107 식입니다. R이 아주 낮을 때 1 아래로 내려가지 않게 자릅니다. */
export function rToMos(r: number): number {
  if (r <= 0) {
    return 1;
  }
  if (r >= 100) {
    return 4.5;
  }
  return Math.max(1, 1 + 0.035 * r + r * (r - 60) * (100 - r) * 7e-6);
}

export function rateR(r: number): MosRating {
  return RATINGS.find(([minimumR]) => r >= minimumR)?.[1] ?? 'bad';
}
