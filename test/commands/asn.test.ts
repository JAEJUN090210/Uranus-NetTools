import { describe, expect, it } from 'vitest';

import { UserError } from '../../src/cli/errors';
import type { CommandGroup } from '../../src/cli/program';
import { runCommand } from '../../src/cli/run';
import { type AsnServices, createAsnCommand } from '../../src/commands/asn';
import type { CaidaClient, Link } from '../../src/core/asn/caida';
import type { RipestatClient, ValidationStatus } from '../../src/core/asn/ripestat';
import { createTestRuntime, type TestRuntimeOptions } from '../helpers/runtime';

// 크기 순서: /14, /15 둘, /16, /20, /22, /24 여섯. 기본 화면에는 앞의 10개만 나옵니다.
const IPV4 = [
  '8.8.8.0/24',
  '35.208.0.0/14',
  '216.239.32.0/24',
  '34.0.0.0/15',
  '142.250.0.0/15',
  '172.217.0.0/16',
  '8.34.208.0/20',
  '199.36.152.0/22',
  '8.8.4.0/24',
  '152.65.252.0/24',
  '192.178.0.0/24',
  '193.186.4.0/24',
];
const IPV6 = ['2404:6800::/32', '2001:4860::/32'];

// 142.250.0.0/15, 199.36.152.0/22, 193.186.4.0/24, 2404:6800::/32에는 이 AS의 ROA가 없습니다.
const ROAS = [
  { asn: 15169, prefix: '35.208.0.0/14', maxLength: 24 },
  { asn: 15169, prefix: '34.0.0.0/15', maxLength: 20 },
  { asn: 15169, prefix: '172.217.0.0/16', maxLength: 24 },
  { asn: 15169, prefix: '8.34.208.0/20', maxLength: 24 },
  { asn: 15169, prefix: '8.8.4.0/24', maxLength: 24 },
  { asn: 15169, prefix: '8.8.8.0/24', maxLength: 24 },
  { asn: 15169, prefix: '152.65.252.0/22', maxLength: 22 },
  { asn: 15169, prefix: '192.178.0.0/15', maxLength: 24 },
  { asn: 15169, prefix: '216.239.32.0/19', maxLength: 24 },
  { asn: 15169, prefix: '2001:4860::/32', maxLength: 48 },
];

const VALIDATION: Record<string, ValidationStatus> = {
  '142.250.0.0/15': 'not-found',
  '199.36.152.0/22': 'invalid',
  '2404:6800::/32': 'not-found',
};

const NEIGHBORS = [
  { asn: 3356, paths: 248 },
  { asn: 6453, paths: 307 },
  { asn: 1299, paths: 348 },
  { asn: 6939, paths: 323 },
  { asn: 6762, paths: 199 },
  { asn: 3257, paths: 141 },
  { asn: 3491, paths: 88 },
  { asn: 2914, paths: 60 },
  { asn: 36040, paths: 322 },
  { asn: 14840, paths: 35 },
  { asn: 34872, paths: 20 },
];

const LINKS: [number, Link][] = [
  [3356, { relationship: 'provider', name: 'LEVEL3 - Level 3 Parent, LLC' }],
  [6453, { relationship: 'provider', name: 'TATA COMMUNICATIONS (AMERICA) INC' }],
  [1299, { relationship: 'peer', name: 'TWELVE99 - Arelion Sweden AB' }],
  [6939, { relationship: 'peer', name: 'HURRICANE - Hurricane Electric LLC' }],
  [6762, { relationship: 'peer', name: 'SEABONE-NET - Telecom Italia Sparkle S.p.A.' }],
  [3257, { relationship: 'peer', name: 'GTT-BACKBONE - GTT Communications Inc.' }],
  [3491, { relationship: 'peer', name: 'PCCWG-APAC-HK - PCCW Global (HK) Limited' }],
  [2914, { relationship: 'peer', name: 'NTT-DATA-2914 - NTT America, Inc.' }],
  [36040, { relationship: 'customer', name: 'YOUTUBE - Google LLC' }],
];

const TXT: Record<string, string> = {
  'AS15169.asn.cymru.com': '15169 | US | arin | 2000-03-30 | GOOGLE, US',
  '8.8.8.8.origin.asn.cymru.com': '15169 | 8.8.8.0/24 | US | arin | 2023-12-28',
  '4.4.8.8.origin.asn.cymru.com': '15169 36040 | 8.8.4.0/24 | US | arin | 2023-12-28',
};

function missing(): Promise<never> {
  return Promise.reject(Object.assign(new Error('queryTxt ENOTFOUND'), { code: 'ENOTFOUND' }));
}

interface Changes {
  readonly ripestat?: Partial<RipestatClient>;
  readonly caida?: Partial<CaidaClient>;
}

function createServices(changes: Changes = {}) {
  const calls: string[] = [];
  const ripestat: RipestatClient = {
    overview: (asn) => {
      calls.push(`overview AS${asn}`);
      return Promise.resolve({ holder: 'GOOGLE - Google LLC', allocated: true });
    },
    prefixes: (asn) => {
      calls.push(`prefixes AS${asn}`);
      return Promise.resolve([...IPV4, ...IPV6]);
    },
    visibility: (asn, context) => {
      calls.push(`visibility AS${asn} ${context.timeoutMs}`);
      return Promise.resolve({
        ipv4: { seeing: 320, total: 324 },
        ipv6: { seeing: 0, total: 314 },
      });
    },
    neighbors: (asn) => {
      calls.push(`neighbors AS${asn}`);
      return Promise.resolve(NEIGHBORS);
    },
    roas: (asn) => {
      calls.push(`roas AS${asn}`);
      return Promise.resolve(ROAS);
    },
    validate: (_asn, prefix) => {
      calls.push(`validate ${prefix}`);
      return Promise.resolve(VALIDATION[prefix] ?? 'valid');
    },
    ...changes.ripestat,
  };
  const caida: CaidaClient = {
    links: (asn) => {
      calls.push(`links AS${asn}`);
      return Promise.resolve(new Map(LINKS));
    },
    names: (asns) => {
      calls.push(`names ${asns.join(',')}`);
      return Promise.resolve(new Map([[14840, 'BR.Digital Telecom']]));
    },
    ...changes.caida,
  };
  const services: AsnServices = {
    ripestat,
    caida,
    dns: () => ({
      resolveTxt: (name) => {
        calls.push(`txt ${name}`);
        const record = TXT[name];
        return record === undefined ? missing() : Promise.resolve([[record]]);
      },
      reverse: () => Promise.resolve([]),
    }),
  };
  return { services, calls };
}

async function asn(args: string[], changes: Changes = {}, runtimeOptions: TestRuntimeOptions = {}) {
  const { services, calls } = createServices(changes);
  const groups: readonly CommandGroup[] = [
    { heading: 'Lookup:', commands: [(runtime) => createAsnCommand(runtime, services)] },
  ];
  const { runtime, stdout, stderr } = createTestRuntime(runtimeOptions);
  const code = await runCommand(['asn', ...args], runtime, groups);
  return { code, stdout: stdout(), stderr: stderr(), calls };
}

/** "Peers (6, showing 5)" 같은 제목 다음의 표 한 덩어리입니다. */
function section(stdout: string, title: string): string[] {
  const start = stdout.split('\n').findIndex((line) => line.startsWith(`${title} (`));
  if (start === -1) {
    return [];
  }
  const rest = stdout.split('\n').slice(start);
  const end = rest.findIndex((line) => line === '');
  return end === -1 ? rest : rest.slice(0, end);
}

describe('unt asn', () => {
  it('shows an overview of the AS', async () => {
    const { code, stdout, stderr } = await asn(['AS15169']);

    expect(code).toBe(0);
    expect(stderr).toBe('');
    expect(stdout).toMatch(/^AS\s+AS15169$/m);
    expect(stdout).toMatch(/^Name\s+GOOGLE - Google LLC$/m);
    expect(stdout).toMatch(/^Country\s+US$/m);
    expect(stdout).toMatch(/^Registry\s+ARIN$/m);
    expect(stdout).toMatch(/^Allocated\s+2000-03-30$/m);
    expect(stdout).toMatch(/^Announced\s+12 IPv4 prefixes \(596,480 addresses\)$/m);
    expect(stdout).toMatch(/^\s+2 IPv6 prefixes \(131,072 \/48s\)$/m);
    expect(stdout).toMatch(/^RPKI\s+9 valid · 2 invalid · 2 not found · 1 not checked$/m);
    expect(stdout).toMatch(/^Neighbors\s+2 upstreams · 6 peers · 1 downstream · 2 unclassified$/m);
    expect(stdout).not.toMatch(/^Visibility/m);
  });

  it('lists the 10 largest prefixes of each family with their RPKI state', async () => {
    const { stdout } = await asn(['AS15169']);

    expect(section(stdout, 'IPv4 prefixes')).toEqual([
      'IPv4 prefixes (12, showing 10 largest)',
      'PREFIX           RPKI',
      '35.208.0.0/14    valid',
      '34.0.0.0/15      valid',
      '142.250.0.0/15   not found',
      '172.217.0.0/16   valid',
      '8.34.208.0/20    valid',
      '199.36.152.0/22  invalid',
      '8.8.4.0/24       valid',
      '8.8.8.0/24       valid',
      '152.65.252.0/24  invalid',
      '192.178.0.0/24   valid',
    ]);
    expect(section(stdout, 'IPv6 prefixes')).toEqual([
      'IPv6 prefixes (2)',
      'PREFIX          RPKI',
      '2001:4860::/32  valid',
      '2404:6800::/32  not found',
    ]);
  });

  it('checks one by one only the shown prefixes that the ROAs of the AS do not decide', async () => {
    const { calls } = await asn(['AS15169']);

    expect(calls.filter((call) => call.startsWith('validate'))).toEqual([
      'validate 142.250.0.0/15',
      'validate 199.36.152.0/22',
      'validate 2404:6800::/32',
    ]);
  });

  it('groups neighbors by relationship, busiest first', async () => {
    const { stdout, calls } = await asn(['AS15169']);

    expect(section(stdout, 'Upstreams')).toEqual([
      'Upstreams (2)',
      'ASN     NAME                               PATHS',
      'AS6453  TATA COMMUNICATIONS (AMERICA) INC    307',
      'AS3356  LEVEL3 - Level 3 Parent, LLC         248',
    ]);
    expect(section(stdout, 'Peers')[0]).toBe('Peers (6, showing 5)');
    expect(section(stdout, 'Peers')).not.toContainEqual(expect.stringContaining('AS2914'));
    expect(section(stdout, 'Downstreams')).toEqual([
      'Downstreams (1)',
      'ASN      NAME                  PATHS',
      'AS36040  YOUTUBE - Google LLC    322',
    ]);
    // 마지막 표 바로 뒤에 안내가 이어집니다.
    expect(section(stdout, 'Unclassified').slice(0, 4)).toEqual([
      'Unclassified (2)',
      'ASN      NAME                PATHS',
      'AS14840  BR.Digital Telecom     35',
      'AS34872  -                      20',
    ]);
    expect(calls).toContain('names 14840,34872');
    expect(stdout).toContain('use --all to list every prefix and neighbor');
    expect(stdout).toContain(
      'source: RIPEstat (routing, RPKI), CAIDA AS Rank (inferred relationships)',
    );
  });

  it('takes a bare AS number', async () => {
    const { code, stdout } = await asn(['15169']);

    expect(code).toBe(0);
    expect(stdout).toMatch(/^AS\s+AS15169$/m);
  });

  it('moves from an IP address to the AS that announces it', async () => {
    const one = await asn(['8.8.8.8']);
    const shared = await asn(['8.8.4.4']);

    expect(one.stdout.split('\n')[0]).toBe('8.8.8.8 is announced by AS15169 as 8.8.8.0/24');
    expect(shared.stdout.split('\n')[0]).toBe(
      '8.8.4.4 is announced by AS15169 (also AS36040) as 8.8.4.0/24',
    );
    // RIPEstat과 CAIDA에는 주소가 아니라 AS 번호만 보냅니다.
    expect(one.calls.filter((call) => !call.startsWith('txt')).join('\n')).not.toContain('8.8.8.8');
  });

  it('refuses inputs that have no public routing without asking anyone', async () => {
    const cases = [
      [
        'AS64512',
        'AS64512 is a private AS number (RFC 6996) and is not used on the public internet',
      ],
      ['AS0', 'AS0 is reserved (RFC 7607) and is not used on the public internet'],
      ['192.168.0.1', '192.168.0.1 is a private or reserved address and is not announced in BGP'],
      [
        'example.com',
        "example.com is a domain name; run 'unt ip example.com' to find the AS of its addresses",
      ],
    ] as const;
    for (const [input, message] of cases) {
      const { code, stderr, calls } = await asn([input]);

      expect(code).toBe(1);
      expect(stderr).toContain(message);
      expect(calls).toEqual([]);
    }
  });

  it('reports addresses that are not announced and AS numbers that are not allocated', async () => {
    const unannounced = await asn(['45.0.0.1']);
    const unallocated = await asn(['AS4199999999'], {
      ripestat: { overview: () => Promise.resolve({ allocated: false }) },
    });

    expect(unannounced.code).toBe(1);
    expect(unannounced.stderr).toContain('45.0.0.1 is not announced in BGP');
    expect(unallocated.code).toBe(1);
    expect(unallocated.stderr).toContain('AS4199999999 is not allocated to any network');
  });

  it('shows only one address family with -6', async () => {
    const { stdout, calls } = await asn(['AS15169', '-6']);

    expect(stdout).toMatch(/^Announced\s+2 IPv6 prefixes \(131,072 \/48s\)$/m);
    expect(stdout).toMatch(/^RPKI\s+1 valid · 0 invalid · 1 not found$/m);
    expect(stdout).not.toContain('IPv4 prefixes');
    expect(calls.filter((call) => call.startsWith('validate'))).toEqual([
      'validate 2404:6800::/32',
    ]);
  });

  it('waits for visibility only when asked, and longer than other requests', async () => {
    const without = await asn(['AS15169']);
    const withVisibility = await asn(['AS15169', '--visibility']);
    const slow = await asn(['AS15169', '--visibility', '-W', '90000']);

    expect(without.calls.some((call) => call.startsWith('visibility'))).toBe(false);
    expect(withVisibility.calls).toContain('visibility AS15169 60000');
    expect(slow.calls).toContain('visibility AS15169 90000');
    // IPv6 대역을 광고하는데 보는 피어가 없으면 그것도 알려줄 만한 정보이므로 0이어도 보여줍니다.
    expect(withVisibility.stdout).toMatch(/^Visibility\s+320\/324 RIS peers \(IPv4\)$/m);
    expect(withVisibility.stdout).toMatch(/^\s+0\/314 RIS peers \(IPv6\)$/m);
  });

  it('prints JSON with the same lists as the table', async () => {
    const { stdout } = await asn(['8.8.8.8', '--json']);
    const json = JSON.parse(stdout) as {
      prefixes: unknown[];
      neighbors: Record<string, unknown[]>;
    };

    expect(json).toMatchObject({
      query: '8.8.8.8',
      asn: 15169,
      via: { address: '8.8.8.8', prefix: '8.8.8.0/24', otherAsns: [] },
      name: 'GOOGLE - Google LLC',
      country: 'US',
      registry: 'arin',
      allocated: '2000-03-30',
      prefixCount: { ipv4: 12, ipv6: 2 },
      addresses: { ipv4: 596_480, ipv6Slash48s: 131_072 },
      visibility: null,
      rpki: { valid: 9, invalid: 2, notFound: 2, notChecked: 1 },
      neighborCount: { upstreams: 2, peers: 6, downstreams: 1, unclassified: 2 },
      errors: [],
    });
    expect(json.prefixes).toHaveLength(12);
    expect(json.prefixes[2]).toEqual({ prefix: '142.250.0.0/15', family: 4, rpki: 'not-found' });
    expect(json.neighbors.peers).toHaveLength(5);
    expect(json.neighbors.unclassified).toEqual([
      { asn: 14840, name: 'BR.Digital Telecom', paths: 35 },
      { asn: 34872, name: null, paths: 20 },
    ]);
  });

  it('lists everything with --all', async () => {
    const { stdout, calls } = await asn(['AS15169', '--all']);

    expect(section(stdout, 'IPv4 prefixes')[0]).toBe('IPv4 prefixes (12)');
    expect(stdout).toMatch(/^193\.186\.4\.0\/24\s+valid$/m);
    expect(section(stdout, 'Peers')[0]).toBe('Peers (6)');
    expect(stdout).toContain('AS2914');
    expect(stdout).not.toContain('use --all');
    expect(calls).toContain('validate 193.186.4.0/24');
  });

  describe('with many prefixes to check', () => {
    const many = Array.from({ length: 600 }, (_, index) => `100.${index >> 8}.${index & 255}.0/24`);
    const noRoas: Changes = {
      ripestat: { prefixes: () => Promise.resolve(many), roas: () => Promise.resolve([]) },
    };
    const validations = (calls: readonly string[]) =>
      calls.filter((call) => call.startsWith('validate')).length;

    it('asks first and checks them when the answer is yes', async () => {
      const questions: string[] = [];
      const { stdout, calls } = await asn(['AS15169', '--all'], noRoas, {
        confirm: (question) => {
          questions.push(question);
          return Promise.resolve(true);
        },
      });

      expect(questions).toEqual([
        'Check RPKI for 600 prefixes one by one (600 requests to RIPEstat, about 1 min)? [y/N] ',
      ]);
      expect(validations(calls)).toBe(600);
      expect(stdout).toMatch(/^RPKI\s+600 valid · 0 invalid · 0 not found$/m);
    });

    it('leaves them unchecked when the answer is no or nobody can answer', async () => {
      const declined = await asn(['AS15169', '--all'], noRoas, {
        confirm: () => Promise.resolve(false),
      });
      const piped = await asn(['AS15169', '--all'], noRoas);

      for (const { code, stdout, calls } of [declined, piped]) {
        expect(code).toBe(0);
        expect(validations(calls)).toBe(0);
        expect(stdout).toMatch(/^RPKI\s+0 valid · 0 invalid · 0 not found · 600 not checked$/m);
        expect(stdout).toContain(
          '600 prefixes were not checked against RPKI; add --yes to check them one by one',
        );
      }
    });

    it('does not ask with --yes', async () => {
      const { calls } = await asn(['AS15169', '--all', '--yes'], noRoas, {
        confirm: () => Promise.reject(new Error('should not ask')),
      });

      expect(validations(calls)).toBe(600);
    });

    it('stops after a few failures instead of asking for every prefix', async () => {
      let asked = 0;
      const { code, stdout, stderr } = await asn(['AS15169', '--all', '--yes'], {
        ripestat: {
          ...noRoas.ripestat,
          validate: () => {
            asked++;
            return Promise.reject(new UserError('RIPEstat is limiting requests, try again later'));
          },
        },
      });

      expect(code).toBe(1);
      expect(asked).toBeLessThan(20);
      expect(stdout).toMatch(/600 not checked$/m);
      expect(stderr).toContain(
        '⚠ RPKI checks: 600 prefixes were not checked (RIPEstat is limiting requests, try again later)',
      );
    });
  });

  it('skips a prefix that fails once and keeps checking the rest', async () => {
    const { code, stdout, stderr } = await asn(['AS15169'], {
      ripestat: {
        validate: (_asn, prefix) =>
          prefix === '142.250.0.0/15'
            ? Promise.reject(
                new UserError('RIPEstat rpki-validation failed (There was a problem.)'),
              )
            : Promise.resolve(VALIDATION[prefix] ?? 'valid'),
      },
    });

    expect(code).toBe(1);
    expect(stdout).toMatch(/^142\.250\.0\.0\/15\s+not checked$/m);
    expect(stdout).toMatch(/^199\.36\.152\.0\/22\s+invalid$/m);
    expect(stderr).toContain(
      '⚠ RPKI checks: 1 prefix was not checked (RIPEstat rpki-validation failed (There was a problem.))',
    );
  });

  it('checks the shown prefixes one by one when the ROA list is unavailable', async () => {
    const { code, stdout, stderr, calls } = await asn(['AS15169', '-6'], {
      ripestat: {
        roas: () => Promise.reject(new UserError('RIPEstat rpki-roas failed (HTTP 500)')),
      },
    });

    expect(code).toBe(0);
    expect(stderr).toBe('');
    expect(stdout).toMatch(/^RPKI\s+1 valid · 0 invalid · 1 not found$/m);
    expect(calls.filter((call) => call.startsWith('validate'))).toEqual([
      'validate 2001:4860::/32',
      'validate 2404:6800::/32',
    ]);
  });

  it('shows neighbors without relationships when CAIDA cannot be reached', async () => {
    const { code, stdout, stderr, calls } = await asn(['AS15169'], {
      caida: {
        links: () =>
          Promise.reject(new UserError('api.asrank.caida.org did not answer within 20000 ms')),
      },
    });

    expect(code).toBe(1);
    expect(stdout).toMatch(/^Neighbors\s+11 unclassified$/m);
    expect(section(stdout, 'Unclassified')[0]).toBe('Unclassified (11, showing 5)');
    expect(calls.some((call) => call.startsWith('names'))).toBe(false);
    expect(stderr).toContain(
      '⚠ neighbor relationships: api.asrank.caida.org did not answer within 20000 ms; neighbors are shown as unclassified',
    );
  });

  it('shows what it has and warns when some lookups fail', async () => {
    const { code, stdout, stderr } = await asn(['AS15169'], {
      ripestat: {
        prefixes: () =>
          Promise.reject(new UserError('stat.ripe.net did not answer within 20000 ms')),
      },
    });

    expect(code).toBe(1);
    expect(stdout).toMatch(/^Name\s+GOOGLE - Google LLC$/m);
    expect(stdout).not.toMatch(/^Announced/m);
    expect(stdout).toContain('Upstreams (2)');
    expect(stderr).toContain('⚠ prefixes: stat.ripe.net did not answer within 20000 ms');
  });

  it('fails when RIPEstat cannot be reached at all', async () => {
    const down = () => Promise.reject(new UserError('cannot reach stat.ripe.net (ENOTFOUND)'));
    const { code, stdout, stderr } = await asn(['AS15169'], {
      ripestat: { overview: down, prefixes: down, neighbors: down, roas: down },
    });

    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain('✖ cannot reach stat.ripe.net (ENOTFOUND)');
  });

  it('keeps the checked prefixes when stopped with Ctrl+C', async () => {
    const controller = new AbortController();
    let count = 0;
    const { code, stdout } = await asn(
      ['AS15169'],
      {
        ripestat: {
          validate: (_asn, prefix) => {
            count++;
            if (count === 2) {
              controller.abort();
              return Promise.reject(new DOMException('aborted', 'AbortError'));
            }
            return Promise.resolve(VALIDATION[prefix] ?? 'valid');
          },
        },
      },
      { signal: controller.signal },
    );

    expect(code).toBe(1);
    expect(stdout).toMatch(/^142\.250\.0\.0\/15\s+not found$/m);
    expect(stdout).toMatch(/^199\.36\.152\.0\/22\s+not checked$/m);
    expect(stdout).toContain('stopped after 1 of 3 RPKI checks');
  });

  it('draws the progress of the checks on a terminal', async () => {
    const { stdout } = await asn(['AS15169'], {}, { tty: true, env: { NO_COLOR: '1' } });

    expect(stdout).toContain('checking RPKI 0/3 · 0 invalid');
  });

  it('hides hints with --quiet', async () => {
    const { stdout } = await asn(['AS15169', '-q']);

    expect(stdout).not.toContain('source:');
    expect(stdout).not.toContain('use --all');
  });
});
