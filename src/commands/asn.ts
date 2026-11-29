import { Command, Option } from 'commander';

import { UserError } from '../cli/errors';
import { parsePositiveInteger } from '../cli/parsers';
import type { Runtime } from '../cli/runtime';
import { type CaidaClient, createCaida, type Link } from '../core/asn/caida';
import { describeReservedAsn, parseAsNumber } from '../core/asn/number';
import { compareBySize, countAddresses, parsePrefix, type Prefix } from '../core/asn/prefix';
import {
  createRipestat,
  MAX_CONCURRENT_REQUESTS,
  type Neighbor,
  type RipestatClient,
  type VisibilityByFamily,
} from '../core/asn/ripestat';
import { createOwnRoaValidator, type RpkiStatus } from '../core/asn/rpki';
import { describeError } from '../core/lookup/address-info';
import {
  type AsRecord,
  lookupAsRecord,
  lookupOrigin,
  type Origin,
  type TxtResolver,
} from '../core/lookup/cymru';
import { createDnsTools, type DnsTools } from '../core/lookup/dns';
import type { LookupContext } from '../core/lookup/registration';
import { isReservedAddress } from '../core/lookup/reserved';
import { parseLookupTarget } from '../core/lookup/target';
import type { Field } from '../ui/fields';
import { Output } from '../ui/output';
import type { Column } from '../ui/table';

/** 기본으로 보여주는 대역 수(주소 체계마다)와 이웃 수(묶음마다)입니다. --all이면 전부 보여줍니다. */
const SHOWN_PREFIXES = 10;
const SHOWN_NEIGHBORS = 5;
/**
 * 대역을 하나씩 확인하는 요청이 이보다 많으면(약 1분) 먼저 묻습니다.
 * RIPEstat은 하루 1000회 넘게 꾸준히 쓰는 경우 등록을 권합니다.
 */
const CONFIRM_CHECKS = 500;
/** RIPEstat에 동시 8개로 물었을 때 초당 약 8개를 확인했습니다(2026-11 측정). 예상 시간에 씁니다. */
const CHECKS_PER_SECOND = 8;
/**
 * --visibility가 쓰는 RIPEstat routing-status는 캐시되지 않은 AS에서 3~37초, 가끔 1분 넘게 걸립니다
 * (2026-11 측정). 가시성을 달라고 했으면 기다리는 것이므로 이 요청만은 -W보다 짧게 끊지 않습니다.
 */
const VISIBILITY_TIMEOUT_MS = 60_000;
/**
 * RIPEstat은 가끔 요청 하나에 일시적인 오류로 답하므로 실패한 대역만 건너뛰고 계속 묻습니다.
 * 실패가 이만큼 쌓이면 장애나 요청 제한으로 보고 나머지는 묻지 않습니다.
 */
const MAX_CHECK_FAILURES = 5;
const PROGRESS_INTERVAL_MS = 100;

type Family = 4 | 6;

interface AsnOptions {
  readonly timeout: number;
  readonly all?: boolean;
  readonly yes?: boolean;
  readonly visibility?: boolean;
  readonly ipv4?: boolean;
  readonly ipv6?: boolean;
}

/** 테스트에서 가짜를 넣을 수 있도록 조회 수단을 모았습니다. */
export interface AsnServices {
  readonly ripestat: RipestatClient;
  readonly caida: CaidaClient;
  readonly dns: (
    timeoutMs: number,
    signal: AbortSignal,
    onFallback?: (message: string) => void,
  ) => DnsTools;
}

/** IP 주소로 물었을 때 그 주소를 광고하는 BGP 대역입니다. */
interface Via {
  readonly address: string;
  readonly prefix?: string;
  readonly otherAsns: readonly number[];
}

interface PrefixEntry {
  readonly prefix: Prefix;
  rpki: RpkiStatus;
}

interface NeighborEntry extends Neighbor {
  name?: string;
}

type GroupKey = 'upstreams' | 'peers' | 'downstreams' | 'unclassified';

interface Group {
  readonly key: GroupKey;
  readonly title: string;
  readonly one: string;
  readonly many: string;
}

/** CAIDA가 추론한 관계로 나눈 이웃 묶음입니다. CAIDA에 관계가 없는 이웃은 미분류입니다. */
const GROUPS: readonly Group[] = [
  { key: 'upstreams', title: 'Upstreams', one: 'upstream', many: 'upstreams' },
  { key: 'peers', title: 'Peers', one: 'peer', many: 'peers' },
  { key: 'downstreams', title: 'Downstreams', one: 'downstream', many: 'downstreams' },
  { key: 'unclassified', title: 'Unclassified', one: 'unclassified', many: 'unclassified' },
];

/** 일부 조회가 실패했을 때 경고를 이 순서로 보여줍니다. */
const SOURCES = [
  'AS name',
  'prefixes',
  'visibility',
  'neighbors',
  'neighbor relationships',
  'neighbor names',
  'registry details',
] as const;

type Source = (typeof SOURCES)[number];

interface Report {
  readonly asn: number;
  readonly via?: Via;
  readonly families: readonly Family[];
  readonly name?: string;
  readonly record?: AsRecord;
  /** RIPEstat에서 대역을 받지 못했으면 undefined입니다. */
  readonly prefixes?: readonly PrefixEntry[];
  readonly shownPrefixes: readonly PrefixEntry[];
  readonly addresses: ReadonlyMap<Family, bigint>;
  readonly visibility?: VisibilityByFamily;
  /** RIPEstat에서 이웃을 받지 못했으면 undefined입니다. */
  readonly groups?: ReadonlyMap<GroupKey, readonly NeighborEntry[]>;
  readonly shownNeighbors: ReadonlyMap<GroupKey, readonly NeighborEntry[]>;
}

interface CheckReport {
  /** 상태를 알아낸 대역 수입니다. */
  readonly done: number;
  readonly total: number;
  /** 확인하지 못한 대역이 있으면 첫 실패의 이유입니다. */
  readonly reason?: string;
}

export function createAsnCommand(
  runtime: Runtime,
  services: AsnServices = {
    ripestat: createRipestat(),
    caida: createCaida(),
    dns: createDnsTools,
  },
): Command {
  return new Command('asn')
    .description('show the prefixes, neighbors and RPKI status of an AS number')
    .argument('<target>', 'AS number (e.g. AS15169) or an IP address it announces')
    .addOption(
      new Option('-W, --timeout <ms>', 'time to wait for each request')
        .argParser(parsePositiveInteger)
        .default(20_000),
    )
    .option('-a, --all', 'list every prefix and neighbor')
    .option('-y, --yes', 'check every listed prefix against RPKI without asking')
    .option('--visibility', 'also show how many RIS peers see the AS (slow)')
    .addOption(new Option('-4, --ipv4', 'show only IPv4 prefixes').conflicts('ipv6'))
    .addOption(new Option('-6, --ipv6', 'show only IPv6 prefixes'))
    .action(async (input: string, options: AsnOptions, command: Command) => {
      const output = new Output(runtime, command.optsWithGlobals());
      const context: LookupContext = {
        signal: runtime.signal,
        timeoutMs: options.timeout,
        onRequest: (description) => {
          output.debug(`querying ${description}`);
        },
      };
      const dns = services.dns(options.timeout, runtime.signal, (message) => {
        output.debug(message);
      });
      const { asn, via } = await findAs(input, dns.resolveTxt, runtime.signal);
      const families: readonly Family[] = options.ipv4 ? [4] : options.ipv6 ? [6] : [4, 6];

      const failures = new Map<Source, string>();
      const attempt = async <T>(source: Source, task: () => Promise<T>) => {
        try {
          return await task();
        } catch (error) {
          if (runtime.signal.aborted) {
            throw error;
          }
          failures.set(source, describeError(error));
          return undefined;
        }
      };

      const [overview, announced, visibility, neighbors, roas, links, record] = await Promise.all([
        attempt('AS name', () => services.ripestat.overview(asn, context)),
        attempt('prefixes', () => services.ripestat.prefixes(asn, context)),
        options.visibility === true
          ? attempt('visibility', () =>
              services.ripestat.visibility(asn, {
                ...context,
                timeoutMs: Math.max(options.timeout, VISIBILITY_TIMEOUT_MS),
              }),
            )
          : undefined,
        attempt('neighbors', () => services.ripestat.neighbors(asn, context)),
        // 아직 개발 중인 데이터라서 받지 못하면 경고 없이 대역을 하나씩 확인합니다.
        services.ripestat.roas(asn, context).catch((error: unknown) => {
          if (runtime.signal.aborted) {
            throw error;
          }
          output.debug(`no ROA list from RIPEstat (${describeError(error)}), checking one by one`);
          return undefined;
        }),
        attempt('neighbor relationships', () => services.caida.links(asn, context)),
        attempt('registry details', () => lookupAsRecord(asn, dns.resolveTxt)),
      ]);
      if ([overview, announced, neighbors].every((value) => value === undefined)) {
        throw new UserError(failures.get('AS name') ?? 'RIPEstat did not answer');
      }
      if (overview?.allocated === false) {
        throw new UserError(`AS${asn} is not allocated to any network`);
      }

      const validate =
        roas === undefined
          ? undefined
          : createOwnRoaValidator(
              asn,
              roas.flatMap(({ asn: owner, prefix, maxLength }) => {
                const parsed = parsePrefix(prefix);
                return parsed === undefined ? [] : [{ asn: owner, prefix: parsed, maxLength }];
              }),
            );
      const prefixes = announced
        ?.flatMap((text) => parsePrefix(text) ?? [])
        .filter((prefix) => families.includes(prefix.family))
        .sort(compareBySize)
        .map((prefix): PrefixEntry => ({ prefix, rpki: validate?.(prefix) ?? 'not-checked' }));
      const shownPrefixes = families.flatMap((family) =>
        first(ofFamily(prefixes ?? [], family), SHOWN_PREFIXES, options.all),
      );
      const groups = neighbors === undefined ? undefined : groupNeighbors(neighbors, links);
      const shownNeighbors = new Map(
        GROUPS.map(({ key }) => [key, first(groups?.get(key) ?? [], SHOWN_NEIGHBORS, options.all)]),
      );

      // 자기 ROA로 판정하지 못한 대역 중 보여줄 것만 RIPEstat에 하나씩 묻습니다.
      const unchecked = shownPrefixes.filter((entry) => entry.rpki === 'not-checked');
      const approved = await approveChecks(unchecked.length, options, runtime);
      const nameless = [...shownNeighbors.values()].flat().filter((entry) => !entry.name);
      const [checks] = await Promise.all([
        approved && unchecked.length > 0
          ? checkPrefixes(
              unchecked,
              (prefix) => services.ripestat.validate(asn, prefix, context),
              runtime,
              output,
            )
          : undefined,
        // CAIDA가 관계를 모르는 이웃은 이름도 없으므로 따로 묻습니다. CAIDA에 닿지 않았으면 묻지 않습니다.
        links === undefined || nameless.length === 0
          ? undefined
          : services.caida
              .names(
                nameless.map((entry) => entry.asn),
                context,
              )
              .then(
                (names) => {
                  for (const entry of nameless) {
                    entry.name = names.get(entry.asn);
                  }
                },
                (error: unknown) => {
                  // Ctrl+C로 멈췄으면 이름 없이 지금까지의 결과를 보여줍니다.
                  if (!runtime.signal.aborted) {
                    failures.set('neighbor names', describeError(error));
                  }
                },
              ),
      ]);

      const report: Report = {
        asn,
        ...(via === undefined ? {} : { via }),
        families,
        ...((overview?.holder ?? record?.name) === undefined
          ? {}
          : { name: overview?.holder ?? record?.name }),
        ...(record === undefined ? {} : { record }),
        ...(prefixes === undefined ? {} : { prefixes }),
        shownPrefixes,
        addresses: new Map(
          families.map((family) => [
            family,
            countAddresses(ofFamily(prefixes ?? [], family).map((entry) => entry.prefix)),
          ]),
        ),
        ...(visibility === undefined ? {} : { visibility }),
        ...(groups === undefined ? {} : { groups }),
        shownNeighbors,
      };

      const warnings = SOURCES.flatMap((source) => {
        const message = failures.get(source);
        if (message === undefined) {
          return [];
        }
        return source === 'neighbor relationships'
          ? [`${source}: ${message}; neighbors are shown as unclassified`]
          : [`${source}: ${message}`];
      });
      if (checks?.reason !== undefined) {
        const left = checks.total - checks.done;
        warnings.push(
          `RPKI checks: ${plural(left, 'prefix was', 'prefixes were')} not checked (${checks.reason})`,
        );
      }
      const interrupted = runtime.signal.aborted;

      output.result({ query: input, ...toJson(report), errors: warnings }, () => {
        if (via !== undefined) {
          output.line(describeVia(asn, via));
          output.line('');
        }
        output.fields(overviewFields(report, output));
        printPrefixes(report, output);
        printNeighbors(report, output);
        if (isTruncated(report)) {
          output.hint('use --all to list every prefix and neighbor');
        }
        if (!approved) {
          output.hint(
            `${plural(unchecked.length, 'prefix was', 'prefixes were')} not checked against RPKI; add --yes to check them one by one`,
          );
        }
        if (interrupted && checks !== undefined && checks.done < checks.total) {
          output.hint(
            `stopped after ${formatCount(checks.done)} of ${formatCount(checks.total)} RPKI checks`,
          );
        }
        output.hint('source: RIPEstat (routing, RPKI), CAIDA AS Rank (inferred relationships)');
      });
      for (const warning of warnings) {
        output.warn(warning);
      }
      runtime.exitCode = warnings.length > 0 || interrupted ? 1 : 0;
    });
}

/** 입력을 AS 번호로 바꿉니다. IP 주소면 Team Cymru DNS로 그 주소를 광고하는 AS를 찾습니다. */
async function findAs(
  input: string,
  resolveTxt: TxtResolver,
  signal: AbortSignal,
): Promise<{ asn: number; via?: Via }> {
  const number = parseAsNumber(input);
  if (number !== undefined) {
    return { asn: publicAsn(number) };
  }
  const target = parseLookupTarget(input);
  if (target.kind === 'asn') {
    return { asn: publicAsn(target.number) };
  }
  if (target.kind === 'domain') {
    throw new UserError(
      `${input} is a domain name; run 'unt ip ${input}' to find the AS of its addresses`,
    );
  }

  const { address, family } = target;
  if (isReservedAddress(address, family)) {
    throw new UserError(`${address} is a private or reserved address and is not announced in BGP`);
  }
  let origin: Origin | undefined;
  try {
    origin = await lookupOrigin(address, family, resolveTxt);
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    throw new UserError(`cannot find the AS of ${address} (${describeError(error)})`);
  }
  const [asn, ...otherAsns] = origin?.asns ?? [];
  if (asn === undefined) {
    throw new UserError(`${address} is not announced in BGP`);
  }
  return {
    asn: publicAsn(asn),
    via: {
      address,
      ...(origin?.prefix === undefined ? {} : { prefix: origin.prefix }),
      otherAsns,
    },
  };
}

/** 사설·문서용·예약 번호는 공개 경로가 없으므로 외부에 묻지 않고 바로 알려줍니다. */
function publicAsn(asn: number): number {
  const reserved = describeReservedAsn(asn);
  if (reserved !== undefined) {
    throw new UserError(`AS${asn} is ${reserved} and is not used on the public internet`);
  }
  return asn;
}

function describeVia(asn: number, via: Via): string {
  const others =
    via.otherAsns.length === 0
      ? ''
      : ` (also ${via.otherAsns.map((other) => `AS${other}`).join(', ')})`;
  const prefix = via.prefix === undefined ? '' : ` as ${via.prefix}`;
  return `${via.address} is announced by AS${asn}${others}${prefix}`;
}

function groupOf(link: Link | undefined): GroupKey {
  switch (link?.relationship) {
    case 'provider':
      return 'upstreams';
    case 'peer':
      return 'peers';
    case 'customer':
      return 'downstreams';
    case undefined:
      return 'unclassified';
  }
}

/** RIPEstat이 본 이웃을 CAIDA 관계로 나누고, 묶음마다 경로 수가 많은 순서로 정렬합니다. */
function groupNeighbors(
  neighbors: readonly Neighbor[],
  links: ReadonlyMap<number, Link> | undefined,
): Map<GroupKey, NeighborEntry[]> {
  const groups = new Map<GroupKey, NeighborEntry[]>(GROUPS.map(({ key }) => [key, []]));
  for (const neighbor of neighbors) {
    const link = links?.get(neighbor.asn);
    groups.get(groupOf(link))?.push({ ...neighbor, name: link?.name });
  }
  for (const list of groups.values()) {
    list.sort((a, b) => b.paths - a.paths || a.asn - b.asn);
  }
  return groups;
}

function first<T>(list: readonly T[], count: number, all: boolean | undefined): T[] {
  return all === true ? [...list] : list.slice(0, count);
}

function ofFamily(prefixes: readonly PrefixEntry[], family: Family): PrefixEntry[] {
  return prefixes.filter((entry) => entry.prefix.family === family);
}

/** 확인할 대역이 많으면 요청 수와 예상 시간을 알리고 묻습니다. 물을 수 없으면(파이프, 스크립트) 확인하지 않습니다. */
async function approveChecks(count: number, options: AsnOptions, runtime: Runtime) {
  if (count <= CONFIRM_CHECKS || options.yes === true) {
    return true;
  }
  if (runtime.confirm === undefined) {
    return false;
  }
  const minutes = Math.max(1, Math.round(count / CHECKS_PER_SECOND / 60));
  return runtime.confirm(
    `Check RPKI for ${formatCount(count)} prefixes one by one (${formatCount(count)} requests to RIPEstat, about ${minutes} min)? [y/N] `,
  );
}

/**
 * 대역을 RIPEstat에 하나씩 물어 RPKI 상태를 채웁니다. RIPEstat이 받는 만큼(동시 8개)씩 묻습니다.
 * 실패한 대역은 확인하지 않은 채로 두고 계속하다가, 실패가 쌓이면 멈춥니다.
 * Ctrl+C로 멈추면 거기까지의 결과를 남깁니다.
 */
async function checkPrefixes(
  entries: readonly PrefixEntry[],
  validate: (prefix: string) => Promise<RpkiStatus>,
  runtime: Runtime,
  output: Output,
): Promise<CheckReport> {
  const progress = createProgress(runtime, output, entries.length);
  let next = 0;
  let done = 0;
  let invalid = 0;
  let failed = 0;
  let reason: string | undefined;
  // await 하는 동안 취소되거나 실패가 쌓일 수 있으므로 매번 다시 확인합니다.
  const stopped = () => runtime.signal.aborted || failed >= MAX_CHECK_FAILURES;

  const work = async () => {
    while (!stopped()) {
      const entry = entries[next++];
      if (entry === undefined) {
        return;
      }
      try {
        entry.rpki = await validate(entry.prefix.text);
        done++;
        if (entry.rpki === 'invalid') {
          invalid++;
        }
      } catch (error) {
        if (runtime.signal.aborted) {
          return;
        }
        failed++;
        reason ??= describeError(error);
      }
      progress.update(done + failed, invalid);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(MAX_CONCURRENT_REQUESTS, entries.length) }, work),
  );
  progress.clear();
  return { done, total: entries.length, ...(reason === undefined ? {} : { reason }) };
}

/** 터미널이면 진행 상황 한 줄을 제자리에서 고쳐 그립니다. */
function createProgress(runtime: Runtime, output: Output, total: number) {
  const live = !output.json && !output.quiet && runtime.stdout.isTTY === true;
  let drawnAt = Number.NEGATIVE_INFINITY;
  const draw = (done: number, invalid: number) => {
    const text = `checking RPKI ${formatCount(done)}/${formatCount(total)} · ${formatCount(invalid)} invalid`;
    runtime.stdout.write(`\r\u001b[2K${output.colors.dim(text)}`);
  };
  if (live) {
    draw(0, 0);
  }
  return {
    update: (done: number, invalid: number) => {
      const now = performance.now();
      if (live && now - drawnAt >= PROGRESS_INTERVAL_MS) {
        drawnAt = now;
        draw(done, invalid);
      }
    },
    clear: () => {
      if (live) {
        runtime.stdout.write('\r\u001b[2K');
      }
    },
  };
}

function countStatuses(prefixes: readonly PrefixEntry[]) {
  const count = (status: RpkiStatus) => prefixes.filter((entry) => entry.rpki === status).length;
  return {
    valid: count('valid'),
    invalid: count('invalid'),
    notFound: count('not-found'),
    notChecked: count('not-checked'),
  };
}

function overviewFields(report: Report, output: Output): Field[] {
  const { record, prefixes, groups } = report;
  return [
    ['AS', `AS${report.asn}`],
    ['Name', report.name],
    ['Country', record?.country],
    ['Registry', record?.registry?.toUpperCase()],
    ['Allocated', record?.allocated],
    ['Announced', prefixes === undefined ? undefined : announcedLines(report, prefixes)],
    ['Visibility', visibilityLines(report)],
    [
      'RPKI',
      prefixes === undefined || prefixes.length === 0
        ? undefined
        : rpkiSummary(countStatuses(prefixes), output),
    ],
    ['Neighbors', groups === undefined ? undefined : neighborSummary(groups)],
  ];
}

function announcedLines(report: Report, prefixes: readonly PrefixEntry[]): string[] {
  const lines = report.families.flatMap((family) => {
    const count = ofFamily(prefixes, family).length;
    if (count === 0) {
      return [];
    }
    const addresses = report.addresses.get(family) ?? 0n;
    // IPv6는 주소 수가 너무 커서 보통 /48 블록 수로 셉니다.
    const size =
      family === 4
        ? plural(addresses, 'address', 'addresses')
        : plural(addresses >> 80n, '/48', '/48s');
    return [`${plural(count, `IPv${family} prefix`, `IPv${family} prefixes`)} (${size})`];
  });
  if (lines.length > 0) {
    return lines;
  }
  return [
    report.families.length === 1 ? `no IPv${report.families[0] ?? 4} prefixes` : 'no prefixes',
  ];
}

function visibilityLines(report: Report): string[] {
  const { visibility, prefixes } = report;
  return report.families.flatMap((family) => {
    const value = family === 4 ? visibility?.ipv4 : visibility?.ipv6;
    // 그 주소 체계로 광고하는 대역이 없으면 보는 피어가 없는 게 당연하므로 뺍니다.
    const announced =
      prefixes === undefined ? (value?.seeing ?? 0) > 0 : ofFamily(prefixes, family).length > 0;
    return value === undefined || !announced
      ? []
      : [`${formatCount(value.seeing)}/${formatCount(value.total)} RIS peers (IPv${family})`];
  });
}

function rpkiSummary(counts: ReturnType<typeof countStatuses>, output: Output): string {
  const invalid = `${formatCount(counts.invalid)} invalid`;
  const parts = [
    `${formatCount(counts.valid)} valid`,
    counts.invalid > 0 ? output.colors.red(invalid) : invalid,
    `${formatCount(counts.notFound)} not found`,
  ];
  if (counts.notChecked > 0) {
    parts.push(`${formatCount(counts.notChecked)} not checked`);
  }
  return parts.join(' · ');
}

function neighborSummary(groups: ReadonlyMap<GroupKey, readonly NeighborEntry[]>): string {
  const parts = GROUPS.flatMap(({ key, one, many }) => {
    const count = groups.get(key)?.length ?? 0;
    return count === 0 ? [] : [plural(count, one, many)];
  });
  return parts.length === 0 ? 'none seen' : parts.join(' · ');
}

function printPrefixes(report: Report, output: Output): void {
  for (const family of report.families) {
    const all = ofFamily(report.prefixes ?? [], family);
    if (all.length === 0) {
      continue;
    }
    const shown = ofFamily(report.shownPrefixes, family);
    output.line('');
    output.line(
      sectionTitle(output, `IPv${family} prefixes`, all.length, shown.length, ' largest'),
    );
    output.table(shown, prefixColumns(output));
  }
}

function printNeighbors(report: Report, output: Output): void {
  for (const { key, title } of GROUPS) {
    const all = report.groups?.get(key) ?? [];
    if (all.length === 0) {
      continue;
    }
    const shown = report.shownNeighbors.get(key) ?? [];
    output.line('');
    output.line(sectionTitle(output, title, all.length, shown.length));
    output.table(shown, neighborColumns());
  }
}

function sectionTitle(output: Output, title: string, total: number, shown: number, which = '') {
  const detail =
    shown < total
      ? `${formatCount(total)}, showing ${formatCount(shown)}${which}`
      : formatCount(total);
  return `${output.colors.bold(title)} ${output.colors.dim(`(${detail})`)}`;
}

function isTruncated(report: Report): boolean {
  return (
    (report.prefixes?.length ?? 0) > report.shownPrefixes.length ||
    GROUPS.some(
      ({ key }) =>
        (report.groups?.get(key)?.length ?? 0) > (report.shownNeighbors.get(key)?.length ?? 0),
    )
  );
}

function colorRpki(output: Output, status: RpkiStatus): string {
  switch (status) {
    case 'valid':
      return output.colors.green('valid');
    case 'invalid':
      return output.colors.red('invalid');
    case 'not-found':
      return output.colors.yellow('not found');
    case 'not-checked':
      return output.colors.dim('not checked');
  }
}

function prefixColumns(output: Output): Column<PrefixEntry>[] {
  return [
    { header: 'PREFIX', value: (entry) => entry.prefix.text },
    { header: 'RPKI', value: (entry) => colorRpki(output, entry.rpki) },
  ];
}

function neighborColumns(): Column<NeighborEntry>[] {
  return [
    { header: 'ASN', value: (entry) => `AS${entry.asn}` },
    { header: 'NAME', value: (entry) => entry.name ?? '-' },
    { header: 'PATHS', value: (entry) => formatCount(entry.paths), align: 'right' },
  ];
}

function toJson(report: Report) {
  const { record, prefixes, visibility, groups, families } = report;
  const perFamily = <T>(value: (family: Family) => T | undefined) =>
    Object.fromEntries(
      families.flatMap((family) => {
        const item = value(family);
        return item === undefined ? [] : [[`ipv${family}`, item]];
      }),
    );
  const addresses = (family: Family) => report.addresses.get(family) ?? 0n;
  return {
    asn: report.asn,
    via:
      report.via === undefined
        ? null
        : {
            address: report.via.address,
            prefix: report.via.prefix ?? null,
            otherAsns: report.via.otherAsns,
          },
    name: report.name ?? null,
    country: record?.country ?? null,
    registry: record?.registry ?? null,
    allocated: record?.allocated ?? null,
    prefixCount:
      prefixes === undefined ? null : perFamily((family) => ofFamily(prefixes, family).length),
    addresses:
      prefixes === undefined
        ? null
        : {
            ...(families.includes(4) ? { ipv4: Number(addresses(4)) } : {}),
            ...(families.includes(6) ? { ipv6Slash48s: Number(addresses(6) >> 80n) } : {}),
          },
    visibility:
      visibility === undefined
        ? null
        : perFamily((family) => (family === 4 ? visibility.ipv4 : visibility.ipv6)),
    rpki: prefixes === undefined ? null : countStatuses(prefixes),
    prefixes: report.shownPrefixes.map((entry) => ({
      prefix: entry.prefix.text,
      family: entry.prefix.family,
      rpki: entry.rpki,
    })),
    neighborCount:
      groups === undefined
        ? null
        : Object.fromEntries(GROUPS.map(({ key }) => [key, groups.get(key)?.length ?? 0])),
    neighbors:
      groups === undefined
        ? null
        : Object.fromEntries(
            GROUPS.map(({ key }) => [
              key,
              (report.shownNeighbors.get(key) ?? []).map((entry) => ({
                asn: entry.asn,
                name: entry.name ?? null,
                paths: entry.paths,
              })),
            ]),
          ),
  };
}

function formatCount(value: number | bigint): string {
  return value.toLocaleString('en-US');
}

function plural(count: number | bigint, one: string, many: string): string {
  return `${formatCount(count)} ${Number(count) === 1 ? one : many}`;
}
