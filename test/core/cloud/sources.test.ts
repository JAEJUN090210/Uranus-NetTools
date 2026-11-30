import { describe, expect, it } from 'vitest';

import {
  CLOUD_SOURCES,
  locateAzure,
  parseAws,
  parseAzure,
  parseCloudflare,
  parseGeofeed,
  parseGoogle,
  parseOracle,
} from '../../../src/core/cloud/sources';

describe('parseAws', () => {
  it('reads IPv4 and IPv6 prefixes and leaves out the catch-all AMAZON service', () => {
    const json = JSON.stringify({
      syncToken: '1795946225',
      createDate: '2026-11-29-09-57-05',
      prefixes: [
        { ip_prefix: '3.34.0.0/15', region: 'ap-northeast-2', service: 'AMAZON' },
        { ip_prefix: '3.34.0.0/15', region: 'ap-northeast-2', service: 'EC2' },
      ],
      ipv6_prefixes: [{ ipv6_prefix: '2600:1f14::/35', region: 'us-west-2', service: 'S3' }],
    });

    expect(parseAws(json)).toEqual([
      { prefix: '3.34.0.0/15', services: [], region: 'ap-northeast-2' },
      { prefix: '3.34.0.0/15', services: ['EC2'], region: 'ap-northeast-2' },
      { prefix: '2600:1f14::/35', services: ['S3'], region: 'us-west-2' },
    ]);
  });
});

describe('parseAzure', () => {
  it('takes the service from the tag name and the region from the tag', () => {
    const json = JSON.stringify({
      changeNumber: 428,
      cloud: 'Public',
      values: [
        {
          name: 'AppService',
          properties: { region: '', addressPrefixes: ['20.41.66.224/27'] },
        },
        {
          name: 'AppService.KoreaCentral',
          properties: { region: 'koreacentral', addressPrefixes: ['20.41.66.224/27'] },
        },
        {
          name: 'AzureCloud.koreacentral',
          properties: { region: 'koreacentral', addressPrefixes: ['20.41.64.0/18'] },
        },
        { name: 'AzureCloud', properties: { region: '', addressPrefixes: ['20.40.0.0/13'] } },
        {
          name: 'AzureFrontDoor.Frontend',
          properties: { region: '', addressPrefixes: ['2620:1ec:4::/46'] },
        },
      ],
    });

    expect(parseAzure(json)).toEqual([
      { prefix: '20.41.66.224/27', services: ['AppService'] },
      { prefix: '20.41.66.224/27', services: ['AppService'], region: 'koreacentral' },
      { prefix: '20.41.64.0/18', services: [], region: 'koreacentral' },
      { prefix: '20.40.0.0/13', services: [] },
      { prefix: '2620:1ec:4::/46', services: ['AzureFrontDoor.Frontend'] },
    ]);
  });
});

describe('locateAzure', () => {
  const file =
    'https://download.microsoft.com/download/7/1/d/71d86715-5596-4529-9b13-da13a5de5b63/ServiceTags_Public_20261123.json';

  it('finds the link to this week’s file on the download page', () => {
    expect(locateAzure(`<a href="${file}" class="button">Download</a>`)).toBe(file);
    expect(locateAzure(`{"url":"${file}","name":"ServiceTags_Public_20261123.json"}`)).toBe(file);
  });

  it('is undefined when the page has no such link', () => {
    expect(locateAzure('<html><body>Page not found</body></html>')).toBeUndefined();
  });
});

describe('parseGoogle', () => {
  it('reads the scope of cloud.json as the region', () => {
    const json = JSON.stringify({
      prefixes: [
        { ipv4Prefix: '34.64.32.0/19', service: 'Google Cloud', scope: 'asia-northeast3' },
        { ipv6Prefix: '2600:1900:4000::/44', service: 'Google Cloud', scope: 'us-central1' },
      ],
    });

    expect(parseGoogle(json)).toEqual([
      { prefix: '34.64.32.0/19', services: [], region: 'asia-northeast3' },
      { prefix: '2600:1900:4000::/44', services: [], region: 'us-central1' },
    ]);
  });

  it('reads goog.json, which has no regions', () => {
    expect(parseGoogle(JSON.stringify({ prefixes: [{ ipv4Prefix: '8.8.8.0/24' }] }))).toEqual([
      { prefix: '8.8.8.0/24', services: [] },
    ]);
  });
});

describe('parseOracle', () => {
  it('uses the tags as services', () => {
    const json = JSON.stringify({
      last_updated_timestamp: '2026-11-26T11:11:43.865595',
      regions: [
        {
          region: 'ap-seoul-1',
          cidrs: [
            { cidr: '132.226.160.0/19', tags: ['OCI'] },
            { cidr: '134.70.96.0/22', tags: ['OSN', 'OBJECT_STORAGE'] },
          ],
        },
      ],
    });

    expect(parseOracle(json)).toEqual([
      { prefix: '132.226.160.0/19', services: ['OCI'], region: 'ap-seoul-1' },
      { prefix: '134.70.96.0/22', services: ['OSN', 'OBJECT_STORAGE'], region: 'ap-seoul-1' },
    ]);
  });
});

describe('parseCloudflare', () => {
  it('reads both address families', () => {
    const json = JSON.stringify({
      result: { ipv4_cidrs: ['104.16.0.0/13'], ipv6_cidrs: ['2606:4700::/32'], etag: 'x' },
      success: true,
    });

    expect(parseCloudflare(json)).toEqual([
      { prefix: '104.16.0.0/13', services: [] },
      { prefix: '2606:4700::/32', services: [] },
    ]);
  });
});

describe('parseGeofeed', () => {
  it('reads the city and country, skipping comments and blank lines', () => {
    const csv = [
      '# This file contains a self-published geofeed as defined in RFC 8805',
      '5.101.96.0/21,NL,NL-NH,Amsterdam,1098 XH',
      '2600:3c00::/32,us,US-TX,Richardson,',
      '"45.32.0.0/21","US","US-NJ","Piscataway, NJ","08854"',
      '192.0.2.0/24,,,,',
      '',
    ].join('\r\n');

    expect(parseGeofeed(csv)).toEqual([
      { prefix: '5.101.96.0/21', services: [], city: 'Amsterdam', country: 'NL' },
      { prefix: '2600:3c00::/32', services: [], city: 'Richardson', country: 'US' },
      { prefix: '45.32.0.0/21', services: [], city: 'Piscataway, NJ', country: 'US' },
      { prefix: '192.0.2.0/24', services: [] },
    ]);
  });
});

describe('JSON lists', () => {
  it.each([parseAws, parseAzure, parseGoogle, parseOracle, parseCloudflare])(
    'gives nothing for an answer that is not the expected JSON',
    (parse) => {
      expect(parse('<html>Service Unavailable</html>')).toEqual([]);
      expect(parse('[1, 2, 3]')).toEqual([]);
    },
  );
});

describe('CLOUD_SOURCES', () => {
  it('uses HTTPS and a different cache file for every list', () => {
    expect(CLOUD_SOURCES.every((source) => source.url.startsWith('https://'))).toBe(true);
    expect(new Set(CLOUD_SOURCES.map((source) => source.id)).size).toBe(CLOUD_SOURCES.length);
  });

  it('only falls back to the whole Google list when no other list matches', () => {
    expect(CLOUD_SOURCES.filter((source) => source.fallback).map((source) => source.id)).toEqual([
      'google',
    ]);
  });
});
