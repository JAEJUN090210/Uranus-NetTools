import { beforeEach, describe, expect, it } from 'vitest';

import { UserError } from '../../src/cli/errors';
import type { CommandGroup } from '../../src/cli/program';
import { runCommand } from '../../src/cli/run';
import { createIpCommand, type IpServices } from '../../src/commands/ip';
import type { CloudMatch } from '../../src/core/cloud/ranges';
import type { CloudRanges, CloudRequest } from '../../src/core/cloud/store';
import type { IpRecord, Registration } from '../../src/core/lookup/records';
import { createTestRuntime } from '../helpers/runtime';

const asked: string[] = [];

const GOOGLE: CloudMatch = { provider: 'Google', services: [], prefix: '8.8.8.0/24' };
/** 클라우드 목록 대신 쓰는 가짜입니다. 테스트마다 바꿔 넣습니다. */
let clouds: CloudRanges;
const cloudRequests: CloudRequest[] = [];

beforeEach(() => {
  clouds = {
    match: (address) => (address === '8.8.8.8' ? GOOGLE : undefined),
    complete: true,
    errors: [],
  };
});

function missing(): Promise<never> {
  return Promise.reject(Object.assign(new Error('queryTxt ENOTFOUND'), { code: 'ENOTFOUND' }));
}

const services: IpServices = {
  registration: {
    domain: () => Promise.reject(new Error('not used')),
    asn: () => Promise.reject(new Error('not used')),
    ip: (address) => {
      asked.push(`rdap ${address}`);
      if (address === '8.8.4.4') {
        return Promise.reject(
          new UserError('the RDAP server is limiting requests, try again later'),
        );
      }
      const registration: Registration<IpRecord> = {
        source: 'rdap',
        server: `https://rdap.example/ip/${address}`,
        record: {
          cidrs: ['8.8.8.0/24'],
          name: 'GOGL',
          organization: 'Google LLC',
          country: 'US',
          abuse: 'network-abuse@google.com',
        },
        raw: {},
      };
      return Promise.resolve(registration);
    },
  },
  dns: () => ({
    resolveTxt: (name) => {
      asked.push(`txt ${name}`);
      if (name === 'AS15169.asn.cymru.com') {
        return Promise.resolve([['15169 | US | arin | 2000-03-30 | GOOGLE, US']]);
      }
      return name.includes('.origin')
        ? Promise.resolve([['15169 | 8.8.8.0/24 | US | arin | 2023-12-28']])
        : missing();
    },
    reverse: (address) => Promise.resolve(address === '8.8.8.8' ? ['dns.google'] : []),
  }),
  resolveAll: (host) =>
    host === 'dns.google'
      ? Promise.resolve([
          { address: '8.8.8.8', family: 4 },
          { address: '2001:4860:4860::8888', family: 6 },
        ])
      : Promise.reject(new UserError(`cannot resolve ${host}`)),
  clouds: (request) => {
    cloudRequests.push(request);
    return Promise.resolve(clouds);
  },
};

const groups: readonly CommandGroup[] = [
  { heading: 'Lookup:', commands: [(runtime) => createIpCommand(runtime, services)] },
];

async function ip(args: string[]) {
  asked.length = 0;
  cloudRequests.length = 0;
  const { runtime, stdout, stderr } = createTestRuntime();
  const code = await runCommand(['ip', ...args], runtime, groups);
  return {
    code,
    stdout: stdout(),
    stderr: stderr(),
    asked: [...asked],
    cloudRequests: [...cloudRequests],
  };
}

describe('unt ip', () => {
  it('shows the details of one address', async () => {
    const { code, stdout } = await ip(['8.8.8.8']);

    expect(code).toBe(0);
    expect(stdout).toMatch(/^Hostname\s+dns\.google$/m);
    expect(stdout).toMatch(/^ASN\s+AS15169 GOOGLE, US$/m);
    expect(stdout).toMatch(/^BGP prefix\s+8\.8\.8\.0\/24$/m);
    expect(stdout).toMatch(/^Organization\s+Google LLC$/m);
    expect(stdout).toMatch(/^Registry\s+ARIN$/m);
    expect(stdout).toMatch(/^Abuse\s+network-abuse@google\.com$/m);
  });

  it('shows which cloud list an address is in, right after the BGP prefix', async () => {
    clouds = {
      match: () => ({
        provider: 'AWS',
        services: ['EC2'],
        region: 'ap-northeast-2',
        prefix: '8.8.8.0/24',
      }),
      complete: true,
      errors: [],
    };
    const { code, stdout, cloudRequests: requests } = await ip(['8.8.8.8']);

    expect(code).toBe(0);
    expect(stdout).toMatch(/^BGP prefix\s+8\.8\.8\.0\/24\nCloud\s+AWS · EC2 · ap-northeast-2$/m);
    expect(requests).toMatchObject([{ refresh: false, timeoutMs: 10_000 }]);
  });

  it('leaves out the cloud line for an address that is in no list', async () => {
    clouds = { match: () => undefined, complete: true, errors: [] };
    const { code, stdout } = await ip(['8.8.8.8']);

    expect(code).toBe(0);
    expect(stdout).not.toContain('Cloud');
  });

  it('lists every address of a domain in a table', async () => {
    clouds = { match: () => undefined, complete: true, errors: [] };
    const { code, stdout } = await ip(['dns.google']);

    expect(code).toBe(0);
    expect(stdout).toMatch(/^ADDRESS\s+HOSTNAME\s+ASN\s+ORGANIZATION\s+NETWORK$/m);
    expect(stdout).toMatch(/^8\.8\.8\.8\s+dns\.google\s+AS15169\s+Google LLC\s+8\.8\.8\.0\/24$/m);
    expect(stdout).toMatch(/^2001:4860:4860::8888\s+-\s+AS15169/m);
  });

  it('adds a CLOUD column once an address of the domain is in a cloud list', async () => {
    const { stdout } = await ip(['dns.google']);

    expect(stdout).toMatch(/^ADDRESS\s+HOSTNAME\s+ASN\s+ORGANIZATION\s+NETWORK\s+CLOUD$/m);
    expect(stdout).toMatch(/^8\.8\.8\.8\s+dns\.google\s+.*8\.8\.8\.0\/24\s+Google$/m);
    expect(stdout).toMatch(/^2001:4860:4860::8888\s+.*\s+-$/m);
  });

  it('does not send private addresses to outside services', async () => {
    const { stdout, asked: queries, cloudRequests: requests } = await ip(['192.168.0.1']);

    expect(stdout).toMatch(/^Scope\s+private or reserved, no public registration$/m);
    expect(queries).toEqual([]);
    // 사설 주소는 클라우드 목록도 읽지 않습니다.
    expect(requests).toEqual([]);
  });

  it('prints the cloud in JSON, or null when no list has the address', async () => {
    const listed = await ip(['8.8.8.8', '--json']);
    clouds = { match: () => undefined, complete: true, errors: [] };
    const unlisted = await ip(['8.8.8.8', '--json']);
    const reserved = await ip(['192.168.0.1', '--json']);

    expect(JSON.parse(listed.stdout) as unknown).toMatchObject({ cloud: GOOGLE, errors: [] });
    expect(JSON.parse(unlisted.stdout) as unknown).toMatchObject({ cloud: null });
    expect(JSON.parse(reserved.stdout) as unknown).not.toHaveProperty('cloud');
  });

  it('skips the cloud lists with --no-cloud', async () => {
    const { code, stdout, cloudRequests: requests } = await ip(['8.8.8.8', '--no-cloud', '--json']);

    expect(code).toBe(0);
    expect(JSON.parse(stdout) as unknown).not.toHaveProperty('cloud');
    expect(requests).toEqual([]);
  });

  it('asks the lists for updates with --refresh-clouds', async () => {
    const { cloudRequests: requests } = await ip(['dns.google', '--refresh-clouds', '-W', '3000']);
    const both = await ip(['8.8.8.8', '--refresh-clouds', '--no-cloud']);

    // 주소가 여럿이어도 목록은 한 번만 읽습니다.
    expect(requests).toMatchObject([{ refresh: true, timeoutMs: 3000 }]);
    expect(both.code).toBe(1);
    expect(both.stderr).toContain(
      "option '--refresh-clouds' cannot be used with option '--no-cloud'",
    );
  });

  it('tells a terminal that it is downloading the lists for the first time', async () => {
    const { runtime, stdout, stderr } = createTestRuntime({ tty: true, env: { NO_COLOR: '1' } });
    const announcing: CommandGroup[] = [
      {
        heading: 'Lookup:',
        commands: [
          (current) =>
            createIpCommand(current, {
              ...services,
              clouds: (request) => {
                request.onFirstDownload?.();
                return Promise.resolve(clouds);
              },
            }),
        ],
      },
    ];
    const code = await runCommand(['ip', '8.8.8.8'], runtime, announcing);

    expect(code).toBe(0);
    expect(stderr()).toBe('\r\u001b[2KDownloading cloud IP ranges (about 8 MB)...\r\u001b[2K');
    expect(stdout()).toMatch(/^Cloud\s+Google$/m);
  });

  it('warns once and fails when a cloud list could not be downloaded', async () => {
    const error = 'cloud ranges: Azure: HTTP 503 from download.microsoft.com';
    clouds = { match: () => undefined, complete: false, errors: [error] };
    const table = await ip(['dns.google']);
    const json = await ip(['dns.google', '--json']);

    expect(table.code).toBe(1);
    expect(table.stderr.split(error)).toHaveLength(2);
    expect(table.stdout).not.toContain('CLOUD');
    const body = JSON.parse(json.stdout) as { addresses: object[]; errors: string[] };
    expect(body.errors).toEqual([error]);
    // 받지 못한 목록이 있으면 '목록에 없음(null)'이라고 단정하지 않습니다.
    expect(body.addresses[0]).not.toHaveProperty('cloud');
  });

  it('prints JSON', async () => {
    const { stdout } = await ip(['8.8.8.8', '--json']);

    expect(JSON.parse(stdout) as unknown).toMatchObject({
      query: '8.8.8.8',
      address: '8.8.8.8',
      family: 4,
      reserved: false,
      hostname: 'dns.google',
      asn: { asn: 15169, name: 'GOOGLE, US', prefix: '8.8.8.0/24' },
      registration: { organization: 'Google LLC' },
      errors: [],
    });
  });

  it('keeps going and warns when one of the lookups fails', async () => {
    const { code, stdout, stderr } = await ip(['8.8.4.4']);

    expect(code).toBe(1);
    expect(stdout).toMatch(/^ASN\s+AS15169 GOOGLE, US$/m);
    expect(stderr).toContain(
      '⚠ 8.8.4.4: RDAP: the RDAP server is limiting requests, try again later',
    );
  });

  it('points AS numbers to whois and reports names that do not resolve', async () => {
    const asn = await ip(['AS15169']);
    const unknown = await ip(['no-such-host.invalid']);

    expect(asn.stderr).toContain("use 'unt whois AS15169' to look up an AS number");
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain('cannot resolve no-such-host.invalid');
  });
});
