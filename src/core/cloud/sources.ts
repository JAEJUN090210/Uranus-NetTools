/** 공개 목록 한 줄에서 읽은 대역과 그 대역을 쓰는 서비스·위치입니다. */
export interface CloudEntry {
  readonly prefix: string;
  /** 대역을 쓰는 서비스입니다. 모든 대역을 뜻하는 이름(AWS AMAZON, Azure AzureCloud)은 넣지 않습니다. */
  readonly services: readonly string[];
  /** 클라우드의 리전 이름입니다. (예: ap-northeast-2, koreacentral) */
  readonly region?: string;
  /** geofeed(RFC 8805)로 위치를 알리는 곳의 도시와 국가 코드입니다. */
  readonly city?: string;
  readonly country?: string;
}

/** IP 대역 목록을 공개하는 곳 하나입니다. */
export interface CloudSource {
  /** 캐시 파일 이름에 쓰는 짧은 이름입니다. */
  readonly id: string;
  /** 화면에 보여줄 이름입니다. */
  readonly provider: string;
  /** 목록 주소입니다. locate가 있으면 목록 주소가 적힌 페이지 주소입니다. */
  readonly url: string;
  /** 목록 주소가 주기적으로 바뀌는 곳(Azure)에서 페이지를 읽어 지금의 목록 주소를 찾습니다. */
  readonly locate?: (page: string) => string | undefined;
  readonly parse: (text: string) => CloudEntry[];
  /** 다른 곳의 대역을 포함하는 목록입니다. 다른 곳에 없을 때만 이 목록으로 판별합니다. */
  readonly fallback?: boolean;
}

type JsonObject = Readonly<Record<string, unknown>>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseObject(text: string): JsonObject {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return {};
  }
  return isObject(body) ? body : {};
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function objects(value: unknown): JsonObject[] {
  return list(value).filter(isObject);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function entry(
  prefix: string | undefined,
  services: readonly (string | undefined)[],
  place: { region?: string; city?: string; country?: string } = {},
): CloudEntry[] {
  if (prefix === undefined) {
    return [];
  }
  const { region, city, country } = place;
  return [
    {
      prefix,
      services: services.filter((service) => service !== undefined),
      ...(region === undefined ? {} : { region }),
      ...(city === undefined ? {} : { city }),
      ...(country === undefined ? {} : { country }),
    },
  ];
}

/** AWS ip-ranges.json입니다. 같은 대역이 AMAZON과 실제 서비스(EC2 등)로 두 번 나옵니다. */
export function parseAws(json: string): CloudEntry[] {
  const body = parseObject(json);
  return [...objects(body.prefixes), ...objects(body.ipv6_prefixes)].flatMap((item) => {
    const service = text(item.service);
    return entry(
      text(item.ip_prefix) ?? text(item.ipv6_prefix),
      [service === 'AMAZON' ? undefined : service],
      { region: text(item.region) },
    );
  });
}

/**
 * Azure 서비스 태그 파일입니다. 리전이 있는 태그는 "AppService.KoreaCentral"처럼 이름 끝에 리전이 붙어 있어 떼어 냅니다.
 * AzureCloud(리전별 AzureCloud.<리전>)는 Azure의 모든 대역이라 서비스로 보지 않고 리전만 씁니다.
 */
export function parseAzure(json: string): CloudEntry[] {
  return objects(parseObject(json).values).flatMap((tag) => {
    const name = text(tag.name);
    const properties = isObject(tag.properties) ? tag.properties : {};
    const region = text(properties.region);
    if (name === undefined) {
      return [];
    }
    const dot = name.lastIndexOf('.');
    const service = region !== undefined && dot > 0 ? name.slice(0, dot) : name;
    return list(properties.addressPrefixes).flatMap((prefix) =>
      entry(text(prefix), [service === 'AzureCloud' ? undefined : service], { region }),
    );
  });
}

/** Azure 서비스 태그 다운로드 페이지에서 이번 주 파일(ServiceTags_Public_YYYYMMDD.json)의 주소를 찾습니다. */
export function locateAzure(page: string): string | undefined {
  return /https:\/\/download\.microsoft\.com\/download\/[^"'\s<>]+?\/ServiceTags_Public_\d{8}\.json/i.exec(
    page,
  )?.[0];
}

/** Google의 cloud.json(scope가 리전)과 goog.json(리전 없음)입니다. */
export function parseGoogle(json: string): CloudEntry[] {
  return objects(parseObject(json).prefixes).flatMap((item) =>
    entry(text(item.ipv4Prefix) ?? text(item.ipv6Prefix), [], { region: text(item.scope) }),
  );
}

/** Oracle Cloud의 public_ip_ranges.json입니다. 태그(OCI, OSN, OBJECT_STORAGE)를 서비스로 씁니다. */
export function parseOracle(json: string): CloudEntry[] {
  return objects(parseObject(json).regions).flatMap((region) =>
    objects(region.cidrs).flatMap((cidr) =>
      entry(text(cidr.cidr), list(cidr.tags).map(text), { region: text(region.region) }),
    ),
  );
}

/** Cloudflare API의 /ips 응답입니다. 서비스·리전 구분이 없습니다. */
export function parseCloudflare(json: string): CloudEntry[] {
  const result = parseObject(json).result;
  const ranges = isObject(result) ? [...list(result.ipv4_cidrs), ...list(result.ipv6_cidrs)] : [];
  return ranges.flatMap((prefix) => entry(text(prefix), []));
}

/** 큰따옴표로 감싼 칸을 지원하는 CSV 한 줄 파서입니다. */
function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line.charAt(index);
    if (quoted) {
      if (char !== '"') {
        field += char;
      } else if (line.charAt(index + 1) === '"') {
        field += '"';
        index++;
      } else {
        quoted = false;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      fields.push(field);
      field = '';
    } else {
      field += char;
    }
  }
  fields.push(field);
  return fields;
}

/** 호스팅 업체가 스스로 공개하는 geofeed(RFC 8805: 대역,국가,지역,도시,우편번호)입니다. #으로 시작하는 줄은 주석입니다. */
export function parseGeofeed(csv: string): CloudEntry[] {
  return csv.split(/\r?\n/).flatMap((line) => {
    if (line.trim() === '' || line.trimStart().startsWith('#')) {
      return [];
    }
    const [prefix, country, , city] = splitCsvLine(line).map(text);
    return entry(prefix, [], { city, country: country?.toUpperCase() });
  });
}

/** 판별에 쓰는 공개 목록입니다. 모두 인증 없이 받을 수 있습니다. */
export const CLOUD_SOURCES: readonly CloudSource[] = [
  {
    id: 'aws',
    provider: 'AWS',
    url: 'https://ip-ranges.amazonaws.com/ip-ranges.json',
    parse: parseAws,
  },
  {
    id: 'azure',
    provider: 'Azure',
    // 파일 이름에 날짜가 들어 있어 매주 바뀌므로 다운로드 페이지에서 지금의 주소를 찾습니다.
    url: 'https://www.microsoft.com/en-us/download/details.aspx?id=56519',
    locate: locateAzure,
    parse: parseAzure,
  },
  {
    id: 'google-cloud',
    provider: 'Google Cloud',
    url: 'https://www.gstatic.com/ipranges/cloud.json',
    parse: parseGoogle,
  },
  {
    // Google 자체 서비스(검색, Gmail, 8.8.8.8 등)입니다. goog.json에는 Google Cloud 고객 대역도 들어 있습니다.
    id: 'google',
    provider: 'Google',
    url: 'https://www.gstatic.com/ipranges/goog.json',
    parse: parseGoogle,
    fallback: true,
  },
  {
    id: 'oracle',
    provider: 'Oracle',
    url: 'https://docs.oracle.com/en-us/iaas/tools/public_ip_ranges.json',
    parse: parseOracle,
  },
  {
    id: 'cloudflare',
    provider: 'Cloudflare',
    url: 'https://api.cloudflare.com/client/v4/ips',
    parse: parseCloudflare,
  },
  {
    id: 'digitalocean',
    provider: 'DigitalOcean',
    url: 'https://www.digitalocean.com/geo/google.csv',
    parse: parseGeofeed,
  },
  {
    id: 'linode',
    provider: 'Linode',
    url: 'https://geoip.linode.com/',
    parse: parseGeofeed,
  },
  {
    id: 'vultr',
    provider: 'Vultr',
    url: 'https://geofeed.constant.com/?csv',
    parse: parseGeofeed,
  },
];
