/** 한 방향(받기 또는 보내기)의 누적 카운터입니다. 운영체제가 알려주지 않는 값은 없습니다. */
export interface DirectionCounters {
  readonly bytes: number;
  readonly packets?: number;
  /** 깨져서 버린 패킷 수입니다. */
  readonly errors?: number;
  /** 버퍼가 차는 등의 이유로 버린 패킷 수입니다. */
  readonly drops?: number;
}

export interface InterfaceCounters {
  readonly name: string;
  readonly rx: DirectionCounters;
  readonly tx: DirectionCounters;
}

/** 한 번에 읽은 모든 인터페이스의 카운터입니다. time(ms)은 같은 reader가 읽은 값끼리의 차이만 의미가 있습니다. */
export interface CounterSnapshot {
  readonly time: number;
  readonly interfaces: readonly InterfaceCounters[];
}

function toCount(text: string | undefined): number | undefined {
  return text !== undefined && /^\d+$/.test(text) ? Number(text) : undefined;
}

function direction(
  bytes: number,
  packets: number | undefined,
  errors: number | undefined,
  drops: number | undefined,
): DirectionCounters {
  return {
    bytes,
    ...(packets === undefined ? {} : { packets }),
    ...(errors === undefined ? {} : { errors }),
    ...(drops === undefined ? {} : { drops }),
  };
}

/**
 * Linux /proc/net/dev를 읽습니다. 이름 뒤 콜론 다음에 받기 8개, 보내기 8개 값이 옵니다.
 * "  eth0: 1234 56 0 0 0 0 0 0 7890 12 0 0 0 0 0 0" (값이 크면 콜론 뒤에 공백이 없기도 합니다)
 */
export function parseProcNetDev(text: string): InterfaceCounters[] {
  const interfaces: InterfaceCounters[] = [];
  for (const line of text.split('\n')) {
    // 리눅스 인터페이스 이름에는 콜론이 들어갈 수 없으므로 첫 콜론까지가 이름입니다.
    const colon = line.indexOf(':');
    if (colon === -1) {
      continue;
    }
    const name = line.slice(0, colon).trim();
    const values = line
      .slice(colon + 1)
      .trim()
      .split(/\s+/)
      .map(toCount);
    const [rxBytes, rxPackets, rxErrors, rxDrops] = values;
    const [txBytes, txPackets, txErrors, txDrops] = values.slice(8);
    if (name === '' || values.length < 16 || rxBytes === undefined || txBytes === undefined) {
      continue;
    }
    interfaces.push({
      name,
      rx: direction(rxBytes, rxPackets, rxErrors, rxDrops),
      tx: direction(txBytes, txPackets, txErrors, txDrops),
    });
  }
  return interfaces;
}

/**
 * BSD 계열(macOS 포함)의 netstat -ibnd 표에서 링크 계층(<Link#N>) 줄만 읽습니다.
 * 주소가 없는 인터페이스는 Address 열이 비므로, 숫자 열은 머리글 이름을 보고 오른쪽부터 맞춥니다.
 * macOS의 Drop은 보내기 대기열에서 버린 수이고 받기 쪽은 알려주지 않습니다. FreeBSD는 Idrop도 줍니다.
 */
export function parseNetstatInterfaces(text: string): InterfaceCounters[] {
  const lines = text.split('\n').map((line) => line.trim().split(/\s+/));
  const header = lines.find((fields) => fields[0] === 'Name' && fields.includes('Ibytes'));
  if (header === undefined) {
    return [];
  }
  const numeric = header.slice(header.indexOf('Address') + 1);
  const interfaces: InterfaceCounters[] = [];
  for (const fields of lines) {
    if (fields[2]?.startsWith('<Link#') !== true || fields.length < 3 + numeric.length) {
      continue;
    }
    const values = fields.slice(-numeric.length);
    const value = (column: string) => {
      const index = numeric.indexOf(column);
      return index === -1 ? undefined : toCount(values[index]);
    };
    const rxBytes = value('Ibytes');
    const txBytes = value('Obytes');
    if (rxBytes === undefined || txBytes === undefined) {
      continue;
    }
    interfaces.push({
      // 꺼진 인터페이스는 이름 뒤에 *가 붙습니다.
      name: (fields[0] ?? '').replace(/\*$/, ''),
      rx: direction(rxBytes, value('Ipkts'), value('Ierrs'), value('Idrop')),
      tx: direction(txBytes, value('Opkts'), value('Oerrs'), value('Drop')),
    });
  }
  return interfaces;
}

const WINDOWS_FIELDS = [
  'rxBytes',
  'txBytes',
  'rxPackets',
  'txPackets',
  'rxErrors',
  'txErrors',
  'rxDrops',
  'txDrops',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Windows PowerShell 도우미가 보내는 한 줄을 읽습니다.
 * {"time": 마이크로초, "interfaces": [{"name": "이...", "rxBytes": 1, ...}]}
 */
export function parseWindowsSample(line: string): CounterSnapshot {
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    throw new Error(`PowerShell sent something unexpected: ${line.slice(0, 80)}`);
  }
  const time = isRecord(data) ? readNumber(data, 'time') : undefined;
  const items = isRecord(data) ? data.interfaces : undefined;
  if (time === undefined || !Array.isArray(items)) {
    throw new Error(`PowerShell sent something unexpected: ${line.slice(0, 80)}`);
  }
  const interfaces: InterfaceCounters[] = [];
  for (const item of items) {
    if (!isRecord(item) || typeof item.name !== 'string') {
      continue;
    }
    const values = Object.fromEntries(
      WINDOWS_FIELDS.map((field) => [field, readNumber(item, field)]),
    ) as Record<(typeof WINDOWS_FIELDS)[number], number | undefined>;
    if (values.rxBytes === undefined || values.txBytes === undefined) {
      continue;
    }
    interfaces.push({
      name: item.name,
      rx: direction(values.rxBytes, values.rxPackets, values.rxErrors, values.rxDrops),
      tx: direction(values.txBytes, values.txPackets, values.txErrors, values.txDrops),
    });
  }
  return { time: time / 1000, interfaces };
}
