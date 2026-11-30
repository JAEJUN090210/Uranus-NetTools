import { describe, expect, it } from 'vitest';

import {
  describeCloud,
  describePlace,
  formatDate,
  formatExpiry,
  locationFields,
} from '../../src/commands/lookup-format';
import { Output } from '../../src/ui/output';
import { createTestRuntime } from '../helpers/runtime';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('formatDate', () => {
  it('keeps only the date of an ISO timestamp', () => {
    expect(formatDate('2028-09-14T04:00:00Z')).toBe('2028-09-14');
    expect(formatDate('someday')).toBe('someday');
    expect(formatDate(undefined)).toBeUndefined();
  });
});

describe('formatExpiry', () => {
  const output = new Output(createTestRuntime().runtime);

  it('shows how long is left', () => {
    const inTwoMonths = new Date(Date.now() + 60 * DAY_MS + 60_000).toISOString();

    expect(formatExpiry(inTwoMonths, output)).toMatch(/^\d{4}-\d{2}-\d{2} \(in 60 days\)$/);
  });

  it('says how long ago an expired date passed', () => {
    const lastWeek = new Date(Date.now() - 7 * DAY_MS - 60_000).toISOString();

    expect(formatExpiry(lastWeek, output)).toMatch(/\(expired 8 days ago\)$/);
  });
});

describe('describePlace', () => {
  it('joins city, region and country without repeating names', () => {
    expect(describePlace({ city: 'Mountain View', region: 'California', countryCode: 'US' })).toBe(
      'Mountain View, California, US',
    );
    expect(describePlace({ city: 'Seoul', region: 'Seoul', countryCode: 'KR' })).toBe('Seoul, KR');
    expect(describePlace({})).toBeUndefined();
  });
});

describe('describeCloud', () => {
  it('joins the provider, services and region', () => {
    expect(
      describeCloud({
        provider: 'AWS',
        services: ['EC2', 'S3'],
        region: 'ap-northeast-2',
        prefix: '3.34.0.0/15',
      }),
    ).toBe('AWS · EC2, S3 · ap-northeast-2');
    expect(
      describeCloud({ provider: 'Azure', services: [], region: 'eastus', prefix: '::/0' }),
    ).toBe('Azure · eastus');
  });

  it('uses the city and country of a geofeed in place of a region', () => {
    expect(
      describeCloud({
        provider: 'DigitalOcean',
        services: [],
        city: 'Amsterdam',
        country: 'NL',
        prefix: '5.101.96.0/21',
      }),
    ).toBe('DigitalOcean · Amsterdam, NL');
    expect(describeCloud({ provider: 'Vultr', services: [], country: 'JP', prefix: '::/0' })).toBe(
      'Vultr · JP',
    );
  });

  it('is only the provider when the list says nothing more', () => {
    expect(describeCloud({ provider: 'Cloudflare', services: [], prefix: '104.16.0.0/13' })).toBe(
      'Cloudflare',
    );
  });
});

describe('locationFields', () => {
  it('can leave out the network so it does not repeat the ip details', () => {
    const fields = locationFields(
      { countryCode: 'US', asn: 15169, organization: 'Google LLC' },
      { network: false },
    );

    expect(fields.find(([label]) => label === 'ASN')?.[1]).toBeUndefined();
  });
});
