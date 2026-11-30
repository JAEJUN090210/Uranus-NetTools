import { addressBits, formatAddress, parsePrefix, truncate } from '../asn/prefix';
import type { CloudEntry, CloudSource } from './sources';

/** 주소가 들어 있는 공개 목록에서 찾은 클라우드 정보입니다. JSON에도 이 모양 그대로 나갑니다. */
export interface CloudMatch {
  readonly provider: string;
  readonly services: readonly string[];
  readonly region?: string;
  readonly city?: string;
  readonly country?: string;
  /** 주소가 들어 있는 가장 좁은 대역입니다. */
  readonly prefix: string;
}

/**
 * 캐시 파일 한 줄 형식입니다: 대역, 서비스(쉼표로 구분), 리전, 도시, 국가를 탭으로 나눕니다.
 * 대역은 정규화한 표기라서 주소에서 만든 대역 표기와 글자 그대로 비교할 수 있습니다.
 */
const SEPARATOR = '\t';

function clean(value: string | undefined): string {
  return (value ?? '').replace(/[\t\r\n]+/g, ' ').trim();
}

/** 대역을 정규화한 표기로 바꿉니다. (예: 2600:1F14:0000::/35 → 2600:1f14::/35) 잘못된 대역은 undefined입니다. */
export function normalizePrefix(prefix: string): string | undefined {
  const parsed = parsePrefix(prefix);
  return parsed === undefined
    ? undefined
    : `${formatAddress(parsed.network, parsed.family)}/${parsed.length}`;
}

/**
 * 목록 항목을 캐시 파일의 줄로 바꿉니다. 같은 대역이 여러 번 나오면(서비스마다 한 번씩 적는 AWS·Azure) 한 줄로 합칩니다.
 * 잘못된 대역은 버립니다.
 */
export function toLines(entries: readonly CloudEntry[]): string[] {
  const merged = new Map<
    string,
    { services: Set<string>; region?: string; city?: string; country?: string }
  >();
  for (const entry of entries) {
    const prefix = normalizePrefix(entry.prefix);
    if (prefix === undefined) {
      continue;
    }
    let target = merged.get(prefix);
    if (target === undefined) {
      target = { services: new Set() };
      merged.set(prefix, target);
    }
    for (const service of entry.services) {
      // 서비스 이름은 쉼표로 이어 적으므로 이름 안의 쉼표는 빈칸으로 바꿉니다.
      const name = clean(service).replaceAll(',', ' ');
      if (name !== '') {
        target.services.add(name);
      }
    }
    target.region ??= entry.region;
    target.city ??= entry.city;
    target.country ??= entry.country;
  }
  return [...merged].map(([prefix, { services, region, city, country }]) =>
    [prefix, [...services].sort().join(','), clean(region), clean(city), clean(country)].join(
      SEPARATOR,
    ),
  );
}

function parseLine(line: string): Omit<CloudEntry, 'prefix'> {
  const [, services = '', region = '', city = '', country = ''] = line.split(SEPARATOR);
  return {
    services: services === '' ? [] : services.split(','),
    ...(region === '' ? {} : { region }),
    ...(city === '' ? {} : { city }),
    ...(country === '' ? {} : { country }),
  };
}

interface Listed {
  readonly source: CloudSource;
  readonly line: string;
}

interface FamilyIndex {
  /** 목록에 있는 대역 길이입니다. 긴(좁은) 것부터 찾습니다. */
  lengths: number[];
  readonly prefixes: Map<string, Listed[]>;
}

/**
 * 여러 곳의 목록을 합쳐 주소가 든 대역을 찾습니다.
 * 수만 줄을 매번 숫자로 바꾸지 않도록 정규화한 대역 표기를 그대로 키로 쓰고, 주소에서 길이별 대역 표기를 만들어 찾아봅니다.
 */
export class CloudIndex {
  private readonly families: Record<4 | 6, FamilyIndex> = {
    4: { lengths: [], prefixes: new Map() },
    6: { lengths: [], prefixes: new Map() },
  };

  /** 캐시 파일의 줄들을 더합니다. */
  add(source: CloudSource, lines: readonly string[]): void {
    const lengths = { 4: new Set(this.families[4].lengths), 6: new Set(this.families[6].lengths) };
    for (const line of lines) {
      const tab = line.indexOf(SEPARATOR);
      const prefix = tab === -1 ? line : line.slice(0, tab);
      const slash = prefix.lastIndexOf('/');
      if (slash === -1) {
        continue;
      }
      const family = prefix.includes(':') ? 6 : 4;
      const listed = this.families[family].prefixes.get(prefix);
      if (listed === undefined) {
        this.families[family].prefixes.set(prefix, [{ source, line }]);
      } else {
        listed.push({ source, line });
      }
      lengths[family].add(Number(prefix.slice(slash + 1)));
    }
    for (const family of [4, 6] as const) {
      this.families[family].lengths = [...lengths[family]].sort((a, b) => b - a);
    }
  }

  /**
   * 주소가 든 대역 중 가장 좁은 것을 고릅니다. 서비스와 리전은 같은 곳의 대역 중 그 정보가 있는 가장 좁은 대역에서 가져옵니다.
   * (Azure는 서비스 태그가 좁은 대역에, 리전은 AzureCloud.<리전>의 넓은 대역에 있는 경우가 있습니다.)
   * 다른 곳의 대역을 포함하는 목록(Google 전체)은 다른 곳에서 찾지 못했을 때만 씁니다.
   */
  match(address: string, family: 4 | 6): CloudMatch | undefined {
    const parsed = parsePrefix(`${address}/${addressBits(family)}`);
    if (parsed === undefined) {
      return undefined;
    }
    const index = this.families[family];
    const hits: { prefix: string; listed: Listed }[] = [];
    for (const length of index.lengths) {
      const prefix = `${formatAddress(truncate(parsed.network, family, length), family)}/${length}`;
      for (const listed of index.prefixes.get(prefix) ?? []) {
        hits.push({ prefix, listed });
      }
    }
    const best = hits.find((hit) => hit.listed.source.fallback !== true) ?? hits[0];
    if (best === undefined) {
      return undefined;
    }
    const details = hits
      .filter((hit) => hit.listed.source === best.listed.source)
      .map((hit) => parseLine(hit.listed.line));
    const services = details.find((detail) => detail.services.length > 0)?.services ?? [];
    const region = details.find((detail) => detail.region !== undefined)?.region;
    const place = details.find(
      (detail) => detail.city !== undefined || detail.country !== undefined,
    );
    return {
      provider: best.listed.source.provider,
      services,
      ...(region === undefined ? {} : { region }),
      ...(place?.city === undefined ? {} : { city: place.city }),
      ...(place?.country === undefined ? {} : { country: place.country }),
      prefix: best.prefix,
    };
  }
}
