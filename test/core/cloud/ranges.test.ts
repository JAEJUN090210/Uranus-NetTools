import { describe, expect, it } from 'vitest';

import { CloudIndex, normalizePrefix, toLines } from '../../../src/core/cloud/ranges';
import type { CloudEntry, CloudSource } from '../../../src/core/cloud/sources';

function source(provider: string, fallback = false): CloudSource {
  return {
    id: provider.toLowerCase().replaceAll(' ', '-'),
    provider,
    url: 'https://example.test/list',
    parse: () => [],
    ...(fallback ? { fallback } : {}),
  };
}

function index(...lists: readonly [CloudSource, readonly CloudEntry[]][]): CloudIndex {
  const cloud = new CloudIndex();
  for (const [listSource, entries] of lists) {
    cloud.add(listSource, toLines(entries));
  }
  return cloud;
}

describe('normalizePrefix', () => {
  it('writes every prefix the same way', () => {
    expect(normalizePrefix('2600:1F14:0000::/35')).toBe('2600:1f14::/35');
    expect(normalizePrefix('3.34.0.10/15')).toBe('3.34.0.0/15');
    expect(normalizePrefix(' 8.8.8.0/24 ')).toBe('8.8.8.0/24');
  });

  it('is undefined for text that is not a prefix', () => {
    expect(normalizePrefix('8.8.8.0')).toBeUndefined();
    expect(normalizePrefix('example.com/24')).toBeUndefined();
  });
});

describe('toLines', () => {
  it('merges the entries of the same prefix into one line', () => {
    expect(
      toLines([
        { prefix: '3.34.0.0/15', services: [], region: 'ap-northeast-2' },
        { prefix: '3.34.0.0/15', services: ['S3'], region: 'ap-northeast-2' },
        { prefix: '3.34.0.0/15', services: ['EC2'] },
      ]),
    ).toEqual(['3.34.0.0/15\tEC2,S3\tap-northeast-2\t\t']);
  });

  it('drops invalid prefixes and keeps tabs and commas out of the fields', () => {
    expect(
      toLines([
        { prefix: 'not a prefix', services: ['EC2'] },
        { prefix: '5.101.96.0/21', services: ['a,b'], city: 'Ams\tterdam\n', country: 'NL' },
      ]),
    ).toEqual(['5.101.96.0/21\ta b\t\tAms terdam\tNL']);
  });
});

describe('CloudIndex', () => {
  it('finds the narrowest prefix with its services and region', () => {
    const cloud = index([
      source('AWS'),
      [
        { prefix: '3.32.0.0/12', services: [], region: 'ap-northeast-2' },
        { prefix: '3.34.0.0/15', services: ['EC2'], region: 'ap-northeast-2' },
      ],
    ]);

    expect(cloud.match('3.34.0.10', 4)).toEqual({
      provider: 'AWS',
      services: ['EC2'],
      region: 'ap-northeast-2',
      prefix: '3.34.0.0/15',
    });
    expect(cloud.match('3.40.0.1', 4)).toEqual({
      provider: 'AWS',
      services: [],
      region: 'ap-northeast-2',
      prefix: '3.32.0.0/12',
    });
  });

  it('takes the region from a wider prefix when the narrowest one has none', () => {
    const cloud = index([
      source('Azure'),
      [
        { prefix: '20.41.66.224/27', services: ['AppService'] },
        { prefix: '20.41.64.0/18', services: [], region: 'koreacentral' },
      ],
    ]);

    expect(cloud.match('20.41.66.230', 4)).toEqual({
      provider: 'Azure',
      services: ['AppService'],
      region: 'koreacentral',
      prefix: '20.41.66.224/27',
    });
  });

  it('finds IPv6 addresses', () => {
    const cloud = index([source('AWS'), [{ prefix: '2001:db8:1000::/36', services: ['S3'] }]]);

    expect(cloud.match('2001:db8:1fff::1', 6)).toEqual({
      provider: 'AWS',
      services: ['S3'],
      prefix: '2001:db8:1000::/36',
    });
    expect(cloud.match('2001:db8:2000::1', 6)).toBeUndefined();
  });

  it('gives the city and country of a geofeed', () => {
    const cloud = index([
      source('DigitalOcean'),
      [{ prefix: '5.101.96.0/21', services: [], city: 'Amsterdam', country: 'NL' }],
    ]);

    expect(cloud.match('5.101.96.10', 4)).toEqual({
      provider: 'DigitalOcean',
      services: [],
      city: 'Amsterdam',
      country: 'NL',
      prefix: '5.101.96.0/21',
    });
  });

  it('uses the whole Google list only when no other list has the address', () => {
    const cloud = index(
      [source('Google Cloud'), [{ prefix: '34.64.32.0/19', services: [], region: 'x' }]],
      [
        source('Google', true),
        [
          { prefix: '34.64.0.0/10', services: [] },
          { prefix: '34.64.32.0/24', services: [] },
        ],
      ],
    );

    expect(cloud.match('34.64.32.10', 4)).toMatchObject({
      provider: 'Google Cloud',
      prefix: '34.64.32.0/19',
    });
    expect(cloud.match('34.100.0.1', 4)).toEqual({
      provider: 'Google',
      services: [],
      prefix: '34.64.0.0/10',
    });
  });

  it('is undefined for addresses that are in no list', () => {
    const cloud = index([source('Cloudflare'), [{ prefix: '104.16.0.0/13', services: [] }]]);

    expect(cloud.match('1.1.1.1', 4)).toBeUndefined();
    expect(cloud.match('2606:4700::1', 6)).toBeUndefined();
    expect(new CloudIndex().match('104.16.0.1', 4)).toBeUndefined();
  });
});
