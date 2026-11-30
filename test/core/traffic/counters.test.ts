import { describe, expect, it } from 'vitest';

import {
  parseNetstatInterfaces,
  parseProcNetDev,
  parseWindowsSample,
} from '../../../src/core/traffic/counters';

const PROC_NET_DEV = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 1234567    8901    0    0    0     0          0         0  1234567    8901    0    0    0     0       0          0
  eth0:9876543210 7654321    3   12    0     0          0       145 123456789  234567    1    0    0     0       0          0
docker0:       0       0    0    0    0     0          0         0        0       0    0    5    0     0       0          0
`;

// macOS netstat -ibnd: 주소가 없는 인터페이스는 Address 열이 비고, 주소 줄은 오류와 드롭을 '-'로 씁니다.
const MACOS_NETSTAT = `Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll Drop
lo0        16384 <Link#1>                        123456     0   45678901   123456     0   45678901     0   0
lo0        16384 127           127.0.0.1         123456     -   45678901   123456     -   45678901     -   -
lo0        16384 ::1/128     ::1                 123456     -   45678901   123456     -   45678901     -   -
gif0*      1280  <Link#2>                             0     0          0        0     0          0     0   0
en0        1500  <Link#6>    a4:83:e7:12:34:56  9876543     2 9876543210  5432109     1  987654321     0   7
en0        1500  fe80::1c2a: fe80:6::1c2a:3b4c  9876543     - 9876543210  5432109     -  987654321     -   -
en0        1500  192.168.1     192.168.1.25     9876543     - 9876543210  5432109     -  987654321     -   -
utun0      1380  <Link#15>                          512     0      65536      768     0      98304     0   0
`;

const FREEBSD_NETSTAT = `Name    Mtu Network       Address              Ipkts Ierrs Idrop     Ibytes    Opkts Oerrs     Obytes  Coll Drop
em0    1500 <Link#1>      08:00:27:aa:bb:cc   123456     0     4   98765432    65432     0    1234567     0    2
em0       - 10.0.2.0/24   10.0.2.15           120000     -     -   97000000    65000     -    1200000     -    -
`;

describe('parseProcNetDev', () => {
  it('reads bytes, packets, errors and drops in both directions', () => {
    expect(parseProcNetDev(PROC_NET_DEV)).toEqual([
      {
        name: 'lo',
        rx: { bytes: 1234567, packets: 8901, errors: 0, drops: 0 },
        tx: { bytes: 1234567, packets: 8901, errors: 0, drops: 0 },
      },
      {
        name: 'eth0',
        rx: { bytes: 9876543210, packets: 7654321, errors: 3, drops: 12 },
        tx: { bytes: 123456789, packets: 234567, errors: 1, drops: 0 },
      },
      {
        name: 'docker0',
        rx: { bytes: 0, packets: 0, errors: 0, drops: 0 },
        tx: { bytes: 0, packets: 0, errors: 0, drops: 5 },
      },
    ]);
  });

  it('skips the header and broken lines', () => {
    expect(parseProcNetDev('Inter-|   Receive\n face |bytes\n  eth0: 1 2 3\n')).toEqual([]);
  });
});

describe('parseNetstatInterfaces', () => {
  it('reads the link-level rows of macOS netstat', () => {
    expect(parseNetstatInterfaces(MACOS_NETSTAT)).toEqual([
      {
        name: 'lo0',
        rx: { bytes: 45678901, packets: 123456, errors: 0 },
        tx: { bytes: 45678901, packets: 123456, errors: 0, drops: 0 },
      },
      {
        name: 'gif0',
        rx: { bytes: 0, packets: 0, errors: 0 },
        tx: { bytes: 0, packets: 0, errors: 0, drops: 0 },
      },
      {
        name: 'en0',
        rx: { bytes: 9876543210, packets: 9876543, errors: 2 },
        tx: { bytes: 987654321, packets: 5432109, errors: 1, drops: 7 },
      },
      {
        name: 'utun0',
        rx: { bytes: 65536, packets: 512, errors: 0 },
        tx: { bytes: 98304, packets: 768, errors: 0, drops: 0 },
      },
    ]);
  });

  it('reads receive drops where netstat reports them (FreeBSD)', () => {
    expect(parseNetstatInterfaces(FREEBSD_NETSTAT)).toEqual([
      {
        name: 'em0',
        rx: { bytes: 98765432, packets: 123456, errors: 0, drops: 4 },
        tx: { bytes: 1234567, packets: 65432, errors: 0, drops: 2 },
      },
    ]);
  });

  it('returns nothing without the byte columns', () => {
    expect(
      parseNetstatInterfaces('Name Mtu Network Address Ipkts Ierrs Opkts Oerrs Coll\n'),
    ).toEqual([]);
  });
});

describe('parseWindowsSample', () => {
  it('reads escaped names and converts the time to milliseconds', () => {
    const line = String.raw`{"time":1500000,"interfaces":[{"name":"이더넷","rxBytes":264525523,"txBytes":59090693,"rxPackets":1000,"txPackets":500,"rxErrors":0,"txErrors":0,"rxDrops":3,"txDrops":0},{"name":"broken"}]}`;

    expect(parseWindowsSample(line)).toEqual({
      time: 1500,
      interfaces: [
        {
          name: '이더넷',
          rx: { bytes: 264525523, packets: 1000, errors: 0, drops: 3 },
          tx: { bytes: 59090693, packets: 500, errors: 0, drops: 0 },
        },
      ],
    });
  });

  it('rejects a line that is not a sample', () => {
    expect(() => parseWindowsSample('Exception calling "GetIPStatistics"')).toThrow(
      'PowerShell sent something unexpected',
    );
    expect(() => parseWindowsSample('{"interfaces":[]}')).toThrow(
      'PowerShell sent something unexpected',
    );
  });
});
