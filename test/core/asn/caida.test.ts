import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type CaidaClient, createCaida, formatAsName } from '../../../src/core/asn/caida';
import type { LookupContext } from '../../../src/core/lookup/registration';
import { type JsonRoute, serveApi } from '../../helpers/lookup';

interface GraphqlRequest {
  readonly query: string;
  readonly variables: Readonly<Record<string, unknown>>;
}

const requests: GraphqlRequest[] = [];
let client: CaidaClient;
let close: () => Promise<void>;

const context: LookupContext = { signal: new AbortController().signal, timeoutMs: 5000 };

function link(relationship: string, asn0: string, asn1: Record<string, unknown>) {
  return { node: { relationship, asn0: { asn: asn0 }, asn1 } };
}

function answer({ query, variables }: GraphqlRequest): JsonRoute {
  if (query.includes('asnLinks')) {
    if (variables.asn === '666') {
      return { body: { errors: [{ message: 'Cannot query field "nope"' }] } };
    }
    if (variables.asn === '667') {
      return { status: 502, body: {} };
    }
    // 첫 페이지 다음에 한 페이지가 더 있습니다.
    const firstPage = variables.offset === 0;
    return {
      body: {
        data: {
          asnLinks: {
            pageInfo: { hasNextPage: firstPage },
            edges: firstPage
              ? [
                  link('provider', '15169', {
                    asn: '3356',
                    asnName: 'LEVEL3',
                    organization: { orgName: 'Level 3 Parent, LLC' },
                  }),
                  link('provider', '15169', {
                    asn: '6453',
                    asnName: 'AS6453',
                    organization: { orgName: 'TATA COMMUNICATIONS (AMERICA) INC' },
                  }),
                  link('peer', '15169', { asn: '1299', asnName: 'TWELVE99', organization: null }),
                  link('customer', '64500', { asn: '15169' }),
                  link('sibling', '15169', { asn: '2' }),
                ]
              : [
                  link('customer', '15169', {
                    asn: '36040',
                    asnName: 'YOUTUBE',
                    organization: { orgName: 'Google LLC' },
                  }),
                ],
          },
        },
      },
    };
  }
  return {
    body: {
      data: {
        asns: {
          edges: [
            {
              node: { asn: '14840', asnName: '', organization: { orgName: 'BR.Digital Telecom' } },
            },
            { node: { asn: '1', asnName: '', organization: null } },
          ],
        },
      },
    },
  };
}

beforeAll(async () => {
  const server = await serveApi(({ method, body }) => {
    const request = JSON.parse(body) as GraphqlRequest;
    requests.push(request);
    return method === 'POST' ? answer(request) : { status: 405, body: {} };
  });
  close = server.close;
  client = createCaida({ url: `${server.base}/v2/graphql` });
});

afterAll(async () => {
  await close();
});

describe('formatAsName', () => {
  it('joins the AS name and the organization', () => {
    expect(formatAsName('TWELVE99', 'Arelion Sweden AB')).toBe('TWELVE99 - Arelion Sweden AB');
    expect(formatAsName('GOOGLE', 'GOOGLE')).toBe('GOOGLE');
    expect(formatAsName('', 'BR.Digital Telecom')).toBe('BR.Digital Telecom');
    expect(formatAsName('TWELVE99', undefined)).toBe('TWELVE99');
    expect(formatAsName(undefined, ' ')).toBeUndefined();
  });

  it('drops AS names that are only the number', () => {
    expect(formatAsName('AS6453', 'TATA COMMUNICATIONS (AMERICA) INC')).toBe(
      'TATA COMMUNICATIONS (AMERICA) INC',
    );
  });
});

describe('createCaida', () => {
  it('reads every page of relationships with the neighbor names', async () => {
    requests.length = 0;
    const links = await client.links(15169, context);

    expect(Object.fromEntries(links)).toEqual({
      3356: { relationship: 'provider', name: 'LEVEL3 - Level 3 Parent, LLC' },
      6453: { relationship: 'provider', name: 'TATA COMMUNICATIONS (AMERICA) INC' },
      1299: { relationship: 'peer', name: 'TWELVE99' },
      36040: { relationship: 'customer', name: 'YOUTUBE - Google LLC' },
    });
    expect(requests.map(({ variables }) => variables)).toEqual([
      { asn: '15169', first: 10_000, offset: 0 },
      { asn: '15169', first: 10_000, offset: 10_000 },
    ]);
  });

  it('looks up names of AS numbers', async () => {
    const names = await client.names([14840, 1], context);

    expect(Object.fromEntries(names)).toEqual({ 14840: 'BR.Digital Telecom' });
    expect(requests.at(-1)?.variables).toEqual({ asns: ['14840', '1'], first: 2 });
  });

  it('does not ask for names of nothing', async () => {
    requests.length = 0;
    expect((await client.names([], context)).size).toBe(0);
    expect(requests).toEqual([]);
  });

  it('explains errors', async () => {
    await expect(client.links(666, context)).rejects.toThrow(
      'CAIDA AS Rank answered an error (Cannot query field "nope")',
    );
    await expect(client.links(667, context)).rejects.toThrow('CAIDA AS Rank answered 502');
  });
});
