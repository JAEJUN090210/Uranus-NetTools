import { UserError } from '../../cli/errors';
import { createLimiter } from '../limit';
import { getJson, type JsonResponse } from '../lookup/http';
import type { LookupContext } from '../lookup/registration';
import { isObject, type JsonObject, readAsn, readCount, readText } from './json';

/**
 * RIPEstat Data API(https://stat.ripe.net/docs/data-api/)입니다. 키 없이 쓸 수 있습니다.
 * 이용 규칙: 한 IP에서 동시에 8개까지, 하루 1000회 넘게 꾸준히 쓰면 등록 권장, sourceapp으로 앱 이름을 밝힙니다.
 */
export const RIPESTAT = 'https://stat.ripe.net';
/** RIPEstat이 요청마다 붙여 달라고 하는 앱 이름입니다. 문제가 생기면 RIPEstat이 이 이름으로 요청을 찾아봅니다. */
export const SOURCE_APP = 'uranus-nettools';
export const MAX_CONCURRENT_REQUESTS = 8;

export interface AsOverview {
  /** "GOOGLE - Google LLC" 같은 AS 이름입니다. */
  readonly holder?: string;
  /** 아직 아무에게도 할당되지 않은 번호면 false입니다. */
  readonly allocated: boolean;
}

export interface Visibility {
  /** 이 AS의 경로를 보는 RIS 피어 수입니다. */
  readonly seeing: number;
  readonly total: number;
}

export interface VisibilityByFamily {
  readonly ipv4?: Visibility;
  readonly ipv6?: Visibility;
}

export interface Neighbor {
  readonly asn: number;
  /** 이 이웃 관계가 나타난 AS 경로 수입니다. */
  readonly paths: number;
}

export interface RoaRecord {
  readonly asn: number;
  readonly prefix: string;
  readonly maxLength: number;
}

export type ValidationStatus = 'valid' | 'invalid' | 'not-found';

export interface RipestatClient {
  overview(asn: number, context: LookupContext): Promise<AsOverview>;
  /** 지금 광고 중인 대역입니다. */
  prefixes(asn: number, context: LookupContext): Promise<string[]>;
  visibility(asn: number, context: LookupContext): Promise<VisibilityByFamily>;
  /** RIS가 본 AS 경로에서 이 AS와 바로 붙어 있던 AS입니다. */
  neighbors(asn: number, context: LookupContext): Promise<Neighbor[]>;
  /** 이 AS가 발행한 ROA입니다. RIPEstat이 개발 중(development)으로 표시한 데이터라 바뀔 수 있습니다. */
  roas(asn: number, context: LookupContext): Promise<RoaRecord[]>;
  /** 대역 하나를 RIPEstat의 RPKI 검증기(Routinator)로 확인합니다. */
  validate(asn: number, prefix: string, context: LookupContext): Promise<ValidationStatus>;
}

export interface RipestatOptions {
  /** 테스트에서 로컬 서버로 바꿉니다. */
  readonly base?: string;
  readonly fetch?: typeof fetch;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}

/** 실패한 응답의 이유입니다. RIPEstat은 messages에 [["error", "이유"]] 형식으로 적어 줍니다. */
function failureReason(response: JsonResponse): string {
  const body = isObject(response.body) ? response.body : {};
  if (body.status === 'maintenance') {
    return 'under maintenance';
  }
  const message = list(body.messages)
    .map((entry) => list(entry))
    .find(([level]) => level === 'error')?.[1];
  return readText(message) ?? `HTTP ${response.status}`;
}

export function createRipestat(options: RipestatOptions = {}): RipestatClient {
  const base = options.base ?? RIPESTAT;
  const limit = createLimiter(MAX_CONCURRENT_REQUESTS);

  async function call(
    name: string,
    params: Readonly<Record<string, string>>,
    context: LookupContext,
  ): Promise<JsonObject> {
    const url = new URL(`/data/${name}/data.json`, base);
    for (const [key, value] of Object.entries({ ...params, sourceapp: SOURCE_APP })) {
      url.searchParams.set(key, value);
    }
    const response = await limit(() => {
      context.onRequest?.(`RIPEstat ${url.href}`);
      return getJson(url.href, {
        signal: context.signal,
        timeoutMs: context.timeoutMs,
        accept: 'application/json',
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      });
    });
    if (response.status === 429) {
      throw new UserError('RIPEstat is limiting requests, try again later');
    }
    const { body } = response;
    if (isObject(body) && body.status === 'ok' && isObject(body.data)) {
      return body.data;
    }
    throw new UserError(`RIPEstat ${name} failed (${failureReason(response)})`);
  }

  const resource = (asn: number) => ({ resource: `AS${asn}` });

  return {
    async overview(asn, context) {
      const data = await call('as-overview', resource(asn), context);
      const holder = readText(data.holder);
      const block = isObject(data.block) ? readText(data.block.desc) : undefined;
      return {
        ...(holder === undefined ? {} : { holder }),
        allocated: block?.toLowerCase() !== 'unallocated',
      };
    },

    async prefixes(asn, context) {
      const data = await call('announced-prefixes', resource(asn), context);
      // 기본 조회 기간(2주) 안에 광고를 멈춘 대역은 빼고, 기간 끝까지 광고 중인 대역만 씁니다.
      const end = readText(data.query_endtime);
      return list(data.prefixes).flatMap((entry) => {
        if (!isObject(entry)) {
          return [];
        }
        const prefix = readText(entry.prefix);
        const last = list(entry.timelines).at(-1);
        const current = end === undefined || (isObject(last) && last.endtime === end);
        return prefix !== undefined && current ? [prefix] : [];
      });
    },

    async visibility(asn, context) {
      const data = await call('routing-status', resource(asn), context);
      const visibility = isObject(data.visibility) ? data.visibility : {};
      const read = (value: unknown): Visibility | undefined => {
        const seeing = isObject(value) ? readCount(value.ris_peers_seeing) : undefined;
        const total = isObject(value) ? readCount(value.total_ris_peers) : undefined;
        return seeing === undefined || total === undefined ? undefined : { seeing, total };
      };
      const ipv4 = read(visibility.v4);
      const ipv6 = read(visibility.v6);
      return { ...(ipv4 === undefined ? {} : { ipv4 }), ...(ipv6 === undefined ? {} : { ipv6 }) };
    },

    async neighbors(asn, context) {
      const data = await call('asn-neighbours', resource(asn), context);
      // 같은 이웃이 경로의 양쪽(left, right)에 모두 나오면 한 줄로 합칩니다.
      const paths = new Map<number, number>();
      for (const entry of list(data.neighbours)) {
        const neighbor = isObject(entry) ? readAsn(entry.asn) : undefined;
        if (isObject(entry) && neighbor !== undefined && neighbor !== asn) {
          paths.set(neighbor, (paths.get(neighbor) ?? 0) + (readCount(entry.power) ?? 0));
        }
      }
      return [...paths].map(([neighbor, count]) => ({ asn: neighbor, paths: count }));
    },

    async roas(asn, context) {
      const data = await call('rpki-roas', resource(asn), context);
      if (!Array.isArray(data.roas)) {
        throw new UserError('RIPEstat rpki-roas answered in an unexpected format');
      }
      return list(data.roas).flatMap((entry) => {
        if (!isObject(entry)) {
          return [];
        }
        const owner = readAsn(entry.asn);
        const prefix = readText(entry.prefix);
        const maxLength = readCount(entry.maxLength);
        return owner === undefined || prefix === undefined || maxLength === undefined
          ? []
          : [{ asn: owner, prefix, maxLength }];
      });
    },

    async validate(asn, prefix, context) {
      const data = await call('rpki-validation', { ...resource(asn), prefix }, context);
      const status = readText(data.status)?.toLowerCase() ?? '';
      if (status === 'valid') {
        return 'valid';
      }
      // RIPEstat은 이유에 따라 invalid_asn, invalid_length로 나눠 줍니다.
      if (status.startsWith('invalid')) {
        return 'invalid';
      }
      if (['unknown', 'not-found', 'not_found', 'notfound'].includes(status)) {
        return 'not-found';
      }
      throw new UserError(`RIPEstat answered an unknown RPKI status "${status}" for ${prefix}`);
    },
  };
}
