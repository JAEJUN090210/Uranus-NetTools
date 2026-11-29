import { UserError } from '../../cli/errors';
import { postJson } from '../lookup/http';
import type { LookupContext } from '../lookup/registration';
import { isObject, type JsonObject, readAsn, readText } from './json';

/**
 * CAIDA AS Rank API(https://api.asrank.caida.org/v2/docs)입니다. 키 없이 쓸 수 있고,
 * BGP 경로로 추론한 AS 사이의 관계(provider, peer, customer)를 한 달에 한 번 새로 계산해 알려줍니다.
 */
export const CAIDA_AS_RANK = 'https://api.asrank.caida.org/v2/graphql';
/** asnLinks가 한 번에 돌려주는 최대 개수입니다. */
const PAGE_SIZE = 10_000;
/** 이웃이 아주 많은 AS에서도 끝없이 묻지 않도록 둔 상한입니다. */
const MAX_PAGES = 10;

/** 조회한 AS에서 본 이웃의 역할입니다. provider는 이 AS에 트랜짓을 파는 업스트림입니다. */
export type Relationship = 'provider' | 'peer' | 'customer';

export interface Link {
  readonly relationship: Relationship;
  /** "TWELVE99 - Arelion Sweden AB"처럼 AS 이름과 조직 이름을 이은 것입니다. */
  readonly name?: string;
}

export interface CaidaClient {
  /** 이웃 AS 번호마다 관계와 이름입니다. */
  links(asn: number, context: LookupContext): Promise<Map<number, Link>>;
  names(asns: readonly number[], context: LookupContext): Promise<Map<number, string>>;
}

export interface CaidaOptions {
  /** 테스트에서 로컬 서버로 바꿉니다. */
  readonly url?: string;
  readonly fetch?: typeof fetch;
}

const AS_FIELDS = 'asn asnName organization { orgName }';

const LINKS_QUERY = `query ($asn: String!, $first: Int!, $offset: Int!) {
  asnLinks(asn: $asn, first: $first, offset: $offset) {
    pageInfo { hasNextPage }
    edges { node { relationship asn0 { asn } asn1 { ${AS_FIELDS} } } }
  }
}`;

const NAMES_QUERY = `query ($asns: [String]!, $first: Int!) {
  asns(asns: $asns, first: $first) { edges { node { ${AS_FIELDS} } } }
}`;

/**
 * AS 이름과 조직 이름을 "AS 이름 - 조직" 형식으로 잇습니다. 하나만 있으면 그것만 씁니다.
 * "AS6453"처럼 번호뿐인 AS 이름은 ASN 열과 겹치므로 뺍니다.
 */
export function formatAsName(
  asnName: string | undefined,
  orgName: string | undefined,
): string | undefined {
  const name = /^as\d+$/i.test(asnName?.trim() ?? '') ? undefined : asnName;
  const parts = [name, orgName].flatMap((part) => readText(part) ?? []);
  return parts.length === 0 ? undefined : [...new Set(parts)].join(' - ');
}

function nameOf(node: JsonObject): string | undefined {
  const organization = isObject(node.organization) ? node.organization : {};
  return formatAsName(readText(node.asnName), readText(organization.orgName));
}

function readRelationship(value: unknown): Relationship | undefined {
  return value === 'provider' || value === 'peer' || value === 'customer' ? value : undefined;
}

function nodes(connection: unknown): JsonObject[] {
  const edges = isObject(connection) && Array.isArray(connection.edges) ? connection.edges : [];
  return (edges as unknown[]).flatMap((edge) =>
    isObject(edge) && isObject(edge.node) ? [edge.node] : [],
  );
}

export function createCaida(options: CaidaOptions = {}): CaidaClient {
  const url = options.url ?? CAIDA_AS_RANK;

  async function query(
    document: string,
    variables: Readonly<Record<string, unknown>>,
    context: LookupContext,
  ): Promise<JsonObject> {
    context.onRequest?.(`CAIDA AS Rank ${url} ${JSON.stringify(variables)}`);
    const response = await postJson(
      url,
      { query: document, variables },
      {
        signal: context.signal,
        timeoutMs: context.timeoutMs,
        accept: 'application/json',
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      },
    );
    const body = isObject(response.body) ? response.body : {};
    if (response.status === 429) {
      throw new UserError('CAIDA AS Rank is limiting requests, try again later');
    }
    // GraphQL은 잘못된 질의에도 200으로 답하고 errors에 이유를 적습니다.
    const [error] = Array.isArray(body.errors) ? (body.errors as unknown[]) : [];
    if (error !== undefined) {
      const message = isObject(error) ? readText(error.message) : undefined;
      throw new UserError(`CAIDA AS Rank answered an error (${message ?? 'unknown'})`);
    }
    if (response.status !== 200 || !isObject(body.data)) {
      throw new UserError(`CAIDA AS Rank answered ${response.status}`);
    }
    return body.data;
  }

  return {
    async links(asn, context) {
      const links = new Map<number, Link>();
      for (let page = 0; page < MAX_PAGES; page++) {
        const data = await query(
          LINKS_QUERY,
          { asn: String(asn), first: PAGE_SIZE, offset: page * PAGE_SIZE },
          context,
        );
        for (const node of nodes(data.asnLinks)) {
          const relationship = readRelationship(node.relationship);
          const self = isObject(node.asn0) ? readAsn(node.asn0.asn) : undefined;
          const neighbor = isObject(node.asn1) ? node.asn1 : {};
          const neighborAsn = readAsn(neighbor.asn);
          // relationship은 asn0(조회한 AS)에서 본 asn1의 역할입니다.
          if (relationship !== undefined && self === asn && neighborAsn !== undefined) {
            const name = nameOf(neighbor);
            links.set(neighborAsn, { relationship, ...(name === undefined ? {} : { name }) });
          }
        }
        const pageInfo = isObject(data.asnLinks) ? data.asnLinks.pageInfo : undefined;
        if (!isObject(pageInfo) || pageInfo.hasNextPage !== true) {
          break;
        }
      }
      return links;
    },

    async names(asns, context) {
      const names = new Map<number, string>();
      for (let start = 0; start < asns.length; start += PAGE_SIZE) {
        const chunk = asns.slice(start, start + PAGE_SIZE).map(String);
        const data = await query(NAMES_QUERY, { asns: chunk, first: chunk.length }, context);
        for (const node of nodes(data.asns)) {
          const asn = readAsn(node.asn);
          const name = nameOf(node);
          if (asn !== undefined && name !== undefined) {
            names.set(asn, name);
          }
        }
      }
      return names;
    },
  };
}
