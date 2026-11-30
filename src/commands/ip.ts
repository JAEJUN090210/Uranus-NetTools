import { Command, Option } from 'commander';

import { UserError } from '../cli/errors';
import { parsePositiveInteger } from '../cli/parsers';
import type { Runtime } from '../cli/runtime';
import { type CloudLoader, loadCloudRanges } from '../core/cloud/store';
import {
  type AddressInfo,
  createRegistrationLookup,
  lookupAddress,
} from '../core/lookup/address-info';
import { createDnsTools, type DnsTools } from '../core/lookup/dns';
import {
  createRegistrationService,
  type LookupContext,
  type RegistrationService,
} from '../core/lookup/registration';
import { parseLookupTarget } from '../core/lookup/target';
import { type IpFamily, resolveAllAddresses } from '../core/resolve';
import { Output } from '../ui/output';
import type { Column } from '../ui/table';
import { addCloudOptions, type CloudOptions, createCloudSession } from './cloud-ranges';
import { addressFields, describeCloud } from './lookup-format';

interface IpOptions extends CloudOptions {
  readonly ipv4?: boolean;
  readonly ipv6?: boolean;
}

/** 테스트에서 실제 네트워크 대신 가짜를 넣을 수 있도록 조회 수단을 한데 모았습니다. */
export interface IpServices {
  readonly registration: RegistrationService;
  readonly dns: (
    timeoutMs: number,
    signal: AbortSignal,
    onFallback?: (message: string) => void,
  ) => DnsTools;
  readonly resolveAll: (
    host: string,
    family: 0 | IpFamily,
  ) => Promise<{ address: string; family: IpFamily }[]>;
  /** 클라우드 공개 IP 목록을 캐시에서 읽거나 내려받습니다. */
  readonly clouds: CloudLoader;
}

export function createIpCommand(
  runtime: Runtime,
  services: IpServices = {
    registration: createRegistrationService(),
    dns: createDnsTools,
    resolveAll: resolveAllAddresses,
    clouds: loadCloudRanges,
  },
): Command {
  const command = new Command('ip')
    .description(
      'show the AS number, network, owner and cloud of an IP address or of every address of a domain',
    )
    .argument('<target>', 'IP address or domain name')
    .addOption(
      new Option('-W, --timeout <ms>', 'time to wait for each lookup')
        .argParser(parsePositiveInteger)
        .default(10_000),
    )
    .addOption(
      new Option('-4, --ipv4', 'use only the IPv4 addresses of a domain').conflicts('ipv6'),
    )
    .addOption(new Option('-6, --ipv6', 'use only the IPv6 addresses of a domain'));
  return addCloudOptions(command).action(
    async (input: string, options: IpOptions, self: Command) => {
      const output = new Output(runtime, self.optsWithGlobals());
      const target = parseLookupTarget(input);
      if (target.kind === 'asn') {
        throw new UserError(`use 'unt whois ${input}' to look up an AS number`);
      }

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
      const clouds = createCloudSession(runtime, output, services.clouds, options);
      const sources = {
        registration: createRegistrationLookup(services.registration),
        resolveTxt: dns.resolveTxt,
        reverse: dns.reverse,
        ...(clouds.load === undefined ? {} : { clouds: clouds.load }),
      };
      const report = (infos: readonly AddressInfo[], cloudErrors: readonly string[]) => {
        for (const error of cloudErrors) {
          output.warn(error);
        }
        for (const info of infos) {
          for (const error of info.errors) {
            output.warn(`${info.address}: ${error}`);
          }
        }
        const failed = cloudErrors.length > 0 || infos.some((info) => info.errors.length > 0);
        runtime.exitCode = failed ? 1 : 0;
      };

      if (target.kind === 'ip') {
        const info = await lookupAddress(target.address, target.family, sources, context);
        const cloudErrors = await clouds.errors();
        output.result({ query: input, ...info, errors: [...info.errors, ...cloudErrors] }, () => {
          output.fields(addressFields(info));
        });
        report([info], cloudErrors);
        return;
      }

      const addresses = await services.resolveAll(
        target.name,
        options.ipv4 ? 4 : options.ipv6 ? 6 : 0,
      );
      const infos = await Promise.all(
        addresses.map(({ address, family }) => lookupAddress(address, family, sources, context)),
      );
      const cloudErrors = await clouds.errors();
      output.result(
        { query: input, domain: target.name, addresses: infos, errors: cloudErrors },
        () => {
          output.table(infos, addressColumns(output, infos));
        },
      );
      report(infos, cloudErrors);
    },
  );
}

function addressColumns(output: Output, infos: readonly AddressInfo[]): Column<AddressInfo>[] {
  const columns: Column<AddressInfo>[] = [
    { header: 'ADDRESS', value: (info) => info.address },
    { header: 'HOSTNAME', value: (info) => info.hostname ?? '-' },
    { header: 'ASN', value: (info) => (info.asn === undefined ? '-' : `AS${info.asn.asn}`) },
    {
      header: 'ORGANIZATION',
      value: (info) =>
        info.reserved
          ? output.colors.dim('private or reserved')
          : (info.registration?.organization ?? info.asn?.name ?? '-'),
    },
    {
      header: 'NETWORK',
      value: (info) => info.asn?.prefix ?? info.registration?.cidrs[0] ?? '-',
    },
  ];
  // 어느 주소도 클라우드 목록에 없으면 빈 열을 보여주지 않습니다.
  if (infos.some((info) => info.cloud != null)) {
    columns.push({
      header: 'CLOUD',
      value: (info) => (info.cloud == null ? '-' : describeCloud(info.cloud)),
    });
  }
  return columns;
}
