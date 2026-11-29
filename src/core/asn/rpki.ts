import { type Prefix, truncate } from './prefix';

/**
 * 대역의 RPKI 경로 원점 검증(RFC 6811) 결과입니다.
 * not-found는 대역을 덮는 ROA가 하나도 없다는 뜻이고, not-checked는 아직 확인하지 않은 대역입니다.
 */
export type RpkiStatus = 'valid' | 'invalid' | 'not-found' | 'not-checked';

/** ROA(Route Origin Authorization): 이 AS가 이 대역을 maxLength 길이까지 광고해도 된다는 서명된 허가입니다. */
export interface Roa {
  readonly asn: number;
  readonly prefix: Prefix;
  readonly maxLength: number;
}

/**
 * 한 AS가 발행한 ROA만으로 그 AS가 광고하는 대역을 판정하는 함수를 만듭니다(RFC 6811).
 * - 대역을 덮고 길이가 maxLength 이하인 ROA가 있으면 valid입니다.
 * - 이 AS의 ROA가 덮지만 길이가 모두 maxLength를 넘으면, 덮는 ROA가 있는데 맞는 것이 없으므로 invalid입니다.
 * - 이 AS의 ROA가 덮지 않으면 다른 AS의 ROA가 있는지에 따라 invalid나 not-found가 되므로 undefined입니다.
 *
 * ROA를 길이와 네트워크 주소로 묶어 두고, 대역의 상위 대역마다 한 번씩만 찾아봅니다.
 * 대역과 ROA가 수천 개씩인 AS에서도 둘을 모두 맞대어 보지 않습니다.
 */
export function createOwnRoaValidator(
  asn: number,
  roas: readonly Roa[],
): (prefix: Prefix) => 'valid' | 'invalid' | undefined {
  const byNetwork = new Map<string, Roa[]>();
  const lengths: Record<4 | 6, Set<number>> = { 4: new Set(), 6: new Set() };
  const key = (family: 4 | 6, length: number, network: bigint) =>
    `${family}/${length}/${network.toString(16)}`;

  for (const roa of roas) {
    if (roa.asn !== asn) {
      continue;
    }
    const { family, length, network } = roa.prefix;
    const id = key(family, length, network);
    byNetwork.set(id, [...(byNetwork.get(id) ?? []), roa]);
    lengths[family].add(length);
  }

  return (prefix) => {
    const covering = [...lengths[prefix.family]]
      .filter((length) => length <= prefix.length)
      .flatMap(
        (length) =>
          byNetwork.get(
            key(prefix.family, length, truncate(prefix.network, prefix.family, length)),
          ) ?? [],
      );
    if (covering.length === 0) {
      return undefined;
    }
    return covering.some((roa) => prefix.length <= roa.maxLength) ? 'valid' : 'invalid';
  };
}
