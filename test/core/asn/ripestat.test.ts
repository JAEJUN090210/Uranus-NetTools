import { setTimeout as delay } from 'node:timers/promises';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createRipestat, type RipestatClient } from '../../../src/core/asn/ripestat';
import type { LookupContext } from '../../../src/core/lookup/registration';
import { type ApiRequest, type JsonRoute, serveApi } from '../../helpers/lookup';

const requests: URL[] = [];
let inFlight = 0;
let mostInFlight = 0;
let client: RipestatClient;
let close: () => Promise<void>;

const context: LookupContext = { signal: new AbortController().signal, timeoutMs: 5000 };

function ok(data: unknown): JsonRoute {
  return { body: { status: 'ok', status_code: 200, messages: [], data } };
}

const VALIDATION: Record<string, string> = {
  '8.8.8.0/24': 'valid',
  '8.8.4.0/24': 'invalid_asn',
  '34.0.0.0/24': 'invalid_length',
  '2001:db8::/32': 'unknown',
  '9.9.9.0/24': 'strange',
};

async function answer({ url }: ApiRequest): Promise<JsonRoute> {
  const resource = url.searchParams.get('resource');
  switch (url.pathname) {
    case '/data/as-overview/data.json':
      return resource === 'AS4199999999'
        ? ok({ holder: '', block: { desc: 'Unallocated' } })
        : ok({ holder: 'GOOGLE - Google LLC', block: { desc: 'Assigned by ARIN' } });
    case '/data/announced-prefixes/data.json':
      return ok({
        query_endtime: '2026-11-29T00:00:00',
        prefixes: [
          { prefix: '8.8.8.0/24', timelines: [{ endtime: '2026-11-29T00:00:00' }] },
          { prefix: '8.8.4.0/24', timelines: [{ endtime: '2026-11-20T00:00:00' }] },
          {
            prefix: '2001:4860::/32',
            timelines: [{ endtime: '2026-11-16T00:00:00' }, { endtime: '2026-11-29T00:00:00' }],
          },
          'not an object',
        ],
      });
    case '/data/routing-status/data.json':
      return ok({
        visibility: {
          v4: { ris_peers_seeing: 320, total_ris_peers: 324 },
          v6: { ris_peers_seeing: 'many' },
        },
      });
    case '/data/asn-neighbours/data.json':
      return ok({
        neighbours: [
          { asn: 3356, type: 'left', power: 248 },
          { asn: 3356, type: 'right', power: 2 },
          { asn: '1299', type: 'uncertain', power: 348 },
          { asn: 15169, type: 'left', power: 1 },
          { asn: 'nope', type: 'left', power: 1 },
        ],
      });
    case '/data/rpki-roas/data.json':
      return resource === 'AS1'
        ? ok({ metadata: {} })
        : ok({
            roas: [
              { asn: '15169', prefix: '8.8.8.0/24', maxLength: 24, ta: 'arin.tal' },
              { asn: '15169', prefix: '34.0.0.0/15', maxLength: '20' },
              { asn: '15169', prefix: '8.8.4.0/24' },
            ],
          });
    case '/data/rpki-validation/data.json': {
      inFlight++;
      mostInFlight = Math.max(mostInFlight, inFlight);
      await delay(30);
      inFlight--;
      const prefix = url.searchParams.get('prefix') ?? '';
      if (prefix === '10.0.0.0/8') {
        return { status: 429, body: {} };
      }
      if (prefix === '10.1.0.0/16') {
        return {
          status: 500,
          body: { status: 'error', messages: [['error', 'There was a problem.']], data: {} },
        };
      }
      if (prefix === '10.2.0.0/16') {
        return { status: 503, body: { status: 'maintenance', data: {} } };
      }
      return ok({ status: VALIDATION[prefix] ?? 'valid' });
    }
    default:
      return { status: 404, body: {} };
  }
}

beforeAll(async () => {
  const server = await serveApi((request) => {
    requests.push(request.url);
    return answer(request);
  });
  close = server.close;
  client = createRipestat({ base: server.base });
});

afterAll(async () => {
  await close();
});

describe('createRipestat', () => {
  it('names the app and the AS in every request', async () => {
    requests.length = 0;
    expect(await client.overview(15169, context)).toEqual({
      holder: 'GOOGLE - Google LLC',
      allocated: true,
    });

    const [url] = requests;
    expect(url?.searchParams.get('resource')).toBe('AS15169');
    expect(url?.searchParams.get('sourceapp')).toBe('uranus-nettools');
  });

  it('notices AS numbers that are not allocated', async () => {
    expect(await client.overview(4_199_999_999, context)).toEqual({ allocated: false });
  });

  it('keeps only the prefixes still announced at the end of the period', async () => {
    expect(await client.prefixes(15169, context)).toEqual(['8.8.8.0/24', '2001:4860::/32']);
  });

  it('reads visibility and skips what it cannot read', async () => {
    expect(await client.visibility(15169, context)).toEqual({ ipv4: { seeing: 320, total: 324 } });
  });

  it('merges a neighbor seen on both sides and leaves out the AS itself', async () => {
    expect(await client.neighbors(15169, context)).toEqual([
      { asn: 3356, paths: 250 },
      { asn: 1299, paths: 348 },
    ]);
  });

  it('reads the ROAs of the AS', async () => {
    expect(await client.roas(15169, context)).toEqual([
      { asn: 15169, prefix: '8.8.8.0/24', maxLength: 24 },
      { asn: 15169, prefix: '34.0.0.0/15', maxLength: 20 },
    ]);
    await expect(client.roas(1, context)).rejects.toThrow(
      'RIPEstat rpki-roas answered in an unexpected format',
    );
  });

  it('maps the RPKI states of RIPEstat to valid, invalid and not-found', async () => {
    expect(await client.validate(15169, '8.8.8.0/24', context)).toBe('valid');
    expect(await client.validate(15169, '8.8.4.0/24', context)).toBe('invalid');
    expect(await client.validate(15169, '34.0.0.0/24', context)).toBe('invalid');
    expect(await client.validate(15169, '2001:db8::/32', context)).toBe('not-found');
    await expect(client.validate(15169, '9.9.9.0/24', context)).rejects.toThrow(
      'RIPEstat answered an unknown RPKI status "strange" for 9.9.9.0/24',
    );
  });

  it('explains failures', async () => {
    await expect(client.validate(15169, '10.0.0.0/8', context)).rejects.toThrow(
      'RIPEstat is limiting requests, try again later',
    );
    await expect(client.validate(15169, '10.1.0.0/16', context)).rejects.toThrow(
      'RIPEstat rpki-validation failed (There was a problem.)',
    );
    await expect(client.validate(15169, '10.2.0.0/16', context)).rejects.toThrow(
      'RIPEstat rpki-validation failed (under maintenance)',
    );
  });

  it('sends at most 8 requests at a time', async () => {
    mostInFlight = 0;
    const prefixes = Array.from({ length: 30 }, (_, index) => `11.${index}.0.0/16`);
    await Promise.all(prefixes.map((prefix) => client.validate(15169, prefix, context)));

    expect(mostInFlight).toBeLessThanOrEqual(8);
    expect(mostInFlight).toBeGreaterThan(1);
  });
});
