# Uranus-NetTools

**CLI-based Network Toolkit Powered by Uranus**

[English](README.md) | 한국어

[![CI](https://github.com/JAEJUN090210/Uranus-NetTools/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/JAEJUN090210/Uranus-NetTools/actions/workflows/ci.yml)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

Uranus-NetTools(`unt`)는 Windows, Linux, macOS에서 동작하는 커맨드라인 네트워크 도구 모음입니다. 자주 쓰는 진단, 스캔, 조회 도구를 하나의 일관된 인터페이스로 묶었습니다. 명령을 한 번씩 실행할 수도 있고, 대화형 셸에 들어가 이어서 입력할 수도 있습니다. TypeScript와 Node.js로 만듭니다.

## 기능

| 분류 | 도구 |
| --- | --- |
| **연결 진단** | ping(시스템 ICMP 또는 TCP 핸드셰이크), 통화 품질(MOS) 추정, traceroute, TCP 포트 연결 확인, 지연시간 측정 |
| **스캔** | TCP connect 포트 스캔, LAN 호스트 탐색(서브넷 스윕), 서비스 배너 확인 |
| **조회** | DNS 레코드(A, AAAA, MX, TXT 등), WHOIS, IP 위치·ASN·클라우드, AS 라우팅과 RPKI, HTTP 헤더, TLS 인증서 |
| **로컬 정보** | 네트워크 인터페이스와 주소, 공인 IP, 기본 게이트웨이, 현재 연결과 대기 중인 포트, 인터페이스별 실시간 대역폭 |

- **두 가지 실행 방식**: 스크립트와 파이프에 쓰기 좋은 서브커맨드, 입력 기록이 남는 대화형 셸
- **사람도 기계도 읽기 쉬운 출력**: 기본은 컬러 표, 스크립트용으로는 `--json`
- **ping에 관리자 권한 불필요**: raw 소켓 대신 시스템 `ping` 명령이나 TCP 핸드셰이크를 사용
- **크로스플랫폼**: Windows, Linux, macOS

## 사용법 (미리보기)

```console
$ unt ping google.com
$ unt scan 192.168.0.1 -p 1-1024
$ unt dns example.com --type MX
$ unt local

$ unt
unt ❯ ping 8.8.8.8
unt ❯ exit
```

### 공통 옵션

| 옵션 | 설명 |
| --- | --- |
| `--json` | 스크립트에서 쓰기 좋게 결과를 JSON으로 출력 |
| `-q, --quiet` | 안내 문구 없이 결과만 출력 |
| `--verbose` | 실행한 시스템 명령 같은 내부 동작을 자세히 출력 |
| `-V, --version` | 버전 번호 출력 (더 자세한 정보는 [`unt version`](#version)) |
| `-h, --help` | 도움말 출력 |

출력이 터미널이 아니거나 `NO_COLOR` 환경 변수가 있으면 색이 자동으로 꺼집니다.

### 대화형 셸

인자 없이 `unt`를 실행하면 대화형 셸이 열립니다. 모든 명령을 커맨드라인에서와 똑같이 쓸 수 있습니다.

- `Tab`으로 명령 이름과 옵션을 완성합니다.
- `help [명령]`은 도움말, `clear`는 화면 지우기, `exit`이나 `quit`은 셸 종료입니다.
- `Ctrl+C`는 셸을 끝내지 않고 실행 중인 명령만 취소합니다. 빈 줄에서 두 번 누르거나 `Ctrl+D`를 누르면 종료합니다.

## 명령

### ping

호스트가 응답하는지, 얼마나 빠른지 확인합니다. ICMP는 시스템 `ping` 명령을 쓰므로 관리자 권한이 필요 없습니다. ICMP가 막힌 곳에서는 `--tcp`로 TCP 연결 시간을 대신 잽니다.

```console
$ unt ping google.com                    # 4번 전송
$ unt ping google.com -t                 # Ctrl+C까지 계속
$ unt ping example.com --tcp             # TCP 443 포트
$ unt ping example.com -p 22             # TCP 22 포트
$ unt ping google.com 1.1.1.1 8.8.8.8    # 여러 호스트를 표로 비교
$ unt ping google.com --mos              # 통화 품질 점수 (20번 전송)
```

| 옵션 | 설명 |
| --- | --- |
| `-c, --count <n>` | 호스트마다 보낼 횟수 (기본값: 4, `--mos`이면 20) |
| `-t, --continuous` | Ctrl+C를 누를 때까지 계속 전송 |
| `-i, --interval <seconds>` | 전송 간격(초) (기본값: 1) |
| `-W, --timeout <ms>` | 응답을 기다리는 시간 (기본값: 2000) |
| `--tcp` | ICMP 대신 TCP 연결 시간을 측정 |
| `-p, --port <port>` | TCP 포트, `--tcp` 포함 (기본값: 443) |
| `-4, --ipv4` / `-6, --ipv6` | IPv4 또는 IPv6만 사용 |
| `--mos` | 지연·지터·손실로 통화 품질(MOS)을 추정 |

요약에는 손실률, 최소/평균/최대, 지터, p95, 응답 시간 스파크라인이 나옵니다. 응답을 하나도 받지 못한 호스트가 있으면 종료 코드는 1입니다.

`--mos`를 주면 요약에 통화 품질 추정 점수가, 비교 표에 MOS 열이 붙어 "이 회선으로 통화(또는 게임)가 괜찮을까?"에 숫자로 답합니다. 점수는 1~4.5 사이의 MOS(평균 의견 점수)이고, 여러 네트워크 모니터링 도구가 쓰는 ITU-T G.107 E-모델 간략식으로 계산합니다.

- 유효 지연 = 평균 왕복 시간 + 2 × 지터 + 10 ms
- R = 93.2 − 유효 지연 / 40, 유효 지연이 160 ms 이상이면 93.2 − (유효 지연 − 120) / 10
- 손실 1%마다 R에서 2.5를 뺌
- MOS = 1 + 0.035 R + 0.000007 R (R − 60) (100 − R)

점수 옆 등급은 ITU-T G.109의 R 구간을 따릅니다. `excellent`(R 90 이상), `good`(80 이상), `fair`(70 이상), `poor`(60 이상), `bad`입니다.

점수는 실제 통화를 잰 값이 아닌 추정치입니다. 통화는 UDP 패킷을 1초에 50개쯤 보내고 품질이 코덱과 지터 버퍼에도 달려 있지만, ping은 1초에 한 번 보냅니다. 이 식은 왕복 시간 전체를 지연으로 세므로 먼 호스트에 엄격합니다. 게임은 통화보다 왕복 시간과 지터에 더 민감하니 그 숫자도 함께 보세요. 표본이 적으면 점수가 흔들리므로 `--mos`는 `-c`가 없으면 20번 보내고, 20번보다 적게 보냈으면 안내를 덧붙입니다. 응답을 하나도 받지 못한 호스트는 점수를 내지 않습니다(JSON에서는 `null`). `--tcp`와 함께 쓰면 TCP 연결 시간으로 추정합니다. `--verbose`는 점수를 계산한 과정을 보여주고, `--json`은 호스트마다 `"mos": { "score", "r", "rating" }`를 덧붙입니다.

### trace

목적지까지 거치는 경유지와 경유지별 응답 시간을 보여줍니다. Windows는 `tracert`, macOS·Linux는 `traceroute`를 실행하고, traceroute가 없는 Linux에서는 `tracepath`로 대신합니다.

```console
$ unt trace google.com          # 호스트 이름 포함
$ unt trace google.com -n       # IP만 표시, 더 빠름
$ unt trace 1.1.1.1 -m 15       # 15홉까지만
$ unt trace google.com --watch  # mtr처럼 경유지를 계속 측정 (Ctrl+C로 멈춤)
$ unt trace google.com -c 20    # 20라운드 측정 후 표 출력
```

| 옵션 | 설명 |
| --- | --- |
| `-m, --max-hops <n>` | 최대 홉 수 (기본값: 30) |
| `-W, --timeout <ms>` | 응답을 기다리는 시간 (기본값: 2000) |
| `-n, --numeric` | 호스트 이름을 조회하지 않고 IP만 표시 |
| `-4, --ipv4` / `-6, --ipv6` | IPv4 또는 IPv6만 사용 |
| `--watch` | 경유지를 계속 측정하며 표를 실시간으로 갱신 |
| `-c, --count <rounds>` | watch 모드에서 측정할 라운드 수, `--watch` 포함 |
| `-i, --interval <seconds>` | watch 모드의 라운드 간격(초) (기본값: 1), `--watch` 포함 |

경유지는 끝나는 대로 한 줄씩 출력됩니다. 목적지에 닿지 못하면 종료 코드는 1입니다.

`--watch`는 Windows의 `pathping`처럼 경로를 한 번 찾은 뒤 라운드마다 모든 경유지에 ping을 보내고, 경유지별 손실률과 최근·평균·최소·최대 응답 시간을 보여줍니다. 라우터는 트래픽을 정상적으로 전달하면서도 ping에는 늦게 답하거나 답하지 않는 경우가 많습니다. 그래서 중간 경유지의 손실은 그 뒤 경유지들까지 이어질 때만 의미가 있습니다.

### scan

호스트에서 열려 있는 TCP 포트를 찾습니다. 포트마다 TCP 연결을 끝까지 맺어 보는 방식(connect 스캔)이라 관리자 권한이 필요 없습니다. 기본으로 [Nmap](https://nmap.org)이 기본 검사하는 포트 1000개를 한 번에 500개씩 확인합니다.

```console
$ unt scan 192.168.0.1                # 자주 쓰는 포트 1000개
$ unt scan 192.168.0.1 -p 22,80,443   # 지정한 포트만
$ unt scan 192.168.0.1 -p 1-1024      # 범위
$ unt scan 192.168.0.1 -p -           # 모든 포트 (1-65535)
$ unt scan 192.168.0.1 --banner       # 서비스가 밝히는 정보도 표시
$ unt scan 192.168.0.1 --all          # 닫힌 포트와 필터링된 포트도 표시
```

| 옵션 | 설명 |
| --- | --- |
| `-p, --ports <list>` | 검사할 포트, `22,80,443`이나 `1-1024`처럼 지정하고 `-`는 전체 (기본값: 자주 쓰는 포트 1000개) |
| `-a, --all` | 닫힌 포트와 필터링된 포트도 표시 |
| `-b, --banner` | 열린 포트가 스스로 밝히는 정보 읽기 |
| `-y, --yes` | 공인 주소도 묻지 않고 검사 |
| `-W, --timeout <ms>` | 포트마다 기다리는 시간 (기본값: 1500) |
| `--concurrency <n>` | 동시에 시도할 포트 수 (기본값: 500) |
| `-4, --ipv4` / `-6, --ipv6` | IPv4 또는 IPv6만 사용 |

연결을 받아 주면 **open**(열림), 호스트가 거부하면 **closed**(닫힘), 시간 안에 아무 응답이 없으면 **filtered**(필터링)입니다. filtered는 대개 방화벽이 연결을 버리는 경우입니다. 표에는 열린 포트만 나오고 나머지는 요약에 개수로 나옵니다. Ctrl+C를 누르면 검사를 멈추고 그때까지 찾은 결과를 보여줍니다.

`--banner`를 주면 SSH, FTP, SMTP처럼 서버가 먼저 보내는 인사말을 기다리고, 인사말이 없으면 HTTP `HEAD` 요청을 보내 상태 줄과 `Server` 헤더를 보여줍니다. TLS도 시도하므로 흔하지 않은 포트의 HTTPS도 TLS 버전과 함께 나오고, MySQL 서버는 버전이 나옵니다.

공인 주소(사설망, 루프백 등 예약된 대역이 아닌 주소)는 남의 시스템일 수 있으므로 검사 전에 확인을 받습니다. 스크립트에서는 `--yes`로 질문을 건너뛸 수 있고, 물어볼 터미널이 없으면 `--yes` 없이는 공인 주소를 검사하지 않습니다. [책임 있는 사용](#책임-있는-사용)을 참고하세요.

기본 포트 목록은 Nmap의 `--top-ports 1000`과 같으며 Nmap `nmap-services`의 빈도 정보로 계산했습니다. 서비스 이름은 [IANA 포트 등록부](https://www.iana.org/assignments/service-names-port-numbers/)를 따릅니다.

### sweep

같은 네트워크(LAN)에서 응답하는 호스트를 찾습니다. 주소마다 ping(ICMP)을 보내고, ping에 답하지 않는 호스트는 흔한 TCP 포트에 연결을 시도하며, 운영체제의 ARP 테이블을 읽어 조용하지만 연결돼 있는 호스트까지 찾습니다. 관리자 권한이 필요 없습니다.

```console
$ unt sweep                      # 이 컴퓨터가 속한 서브넷
$ unt sweep 192.168.0.0/24       # 특정 네트워크
$ unt sweep 192.168.0.1-50       # 범위
$ unt sweep 10.0.0.0/24 --no-hostnames   # 이름 조회 생략, 더 빠름
```

| 옵션 | 설명 |
| --- | --- |
| `-W, --timeout <ms>` | 각 탐색을 기다리는 시간 (기본값: 1000) |
| `--concurrency <n>` | 동시에 탐색할 호스트 수 (기본값: 64) |
| `--no-hostnames` | 호스트 이름을 조회하지 않음 (더 빠름) |
| `-y, --yes` | 공인 범위도 묻지 않고 검사 |

범위 없이 실행하면 이 컴퓨터가 속한 서브넷을 검사합니다. CIDR 블록(`192.168.0.0/24`), 범위(`192.168.0.1-50` 또는 `192.168.0.1-192.168.0.50`), 단일 주소를 지정할 수 있습니다. 한 번에 최대 65,536개 주소(`/16`)까지 검사하며, 더 큰 네트워크는 여러 번 나눠 실행합니다.

호스트마다 이름, MAC 주소, 제조사, 응답 시간을 보여줍니다. 이름은 역방향 DNS, NetBIOS(주로 Windows PC), mDNS(Apple 기기·프린터 등이 쓰는 `.local` 이름) 중 먼저 답하는 것을 씁니다. MAC 주소와 제조사는 ARP 테이블에서 읽으므로 같은 LAN에 있는 호스트에만 나옵니다. 제조사는 [IEEE OUI 등록부](https://standards.ieee.org/products-programs/regauth/)를 내장해 조회하므로 인터넷 없이도 동작합니다. 무작위(사생활 보호) MAC 주소를 쓰는 기기는 제조사가 나오지 않습니다.

공인 범위(사설망·루프백 등 예약된 대역이 아닌 주소)는 남의 시스템일 수 있으므로 검사 전에 확인을 받습니다. 스크립트에서는 `--yes`로 질문을 건너뛸 수 있고, 물어볼 터미널이 없으면 `--yes` 없이는 공인 범위를 검사하지 않습니다. [책임 있는 사용](#책임-있는-사용)을 참고하세요. Ctrl+C를 누르면 검사를 멈추고 그때까지 찾은 결과를 보여줍니다.

### dns

도메인의 DNS 레코드를 조회합니다. `--type`을 주지 않으면 흔히 필요한 레코드(A, AAAA, CNAME, MX, NS, TXT, SOA, CAA)를 한 번에 조회하고 TTL을 함께 보여줍니다. IP 주소를 주면 역방향(PTR) 조회를 합니다.

```console
$ unt dns example.com                  # 주요 레코드
$ unt dns example.com -t MX -t TXT     # 지정한 타입만
$ unt dns 8.8.8.8                      # 역방향 조회
$ unt dns example.com --server 9.9.9.9 # 특정 서버에 질의
$ unt dns example.com --compare        # 여러 서버의 답 비교
$ unt dns example.com --trace          # 루트부터 위임 경로 추적
```

| 옵션 | 설명 |
| --- | --- |
| `-t, --type <types...>` | 조회할 레코드 타입 (기본값: 주요 레코드) |
| `-s, --server <address>` | 시스템 DNS 대신 물어볼 서버의 IP 주소 |
| `--compare` | 시스템 DNS와 공개 DNS의 답을 비교 |
| `--trace` | 루트 서버부터 위임을 따라가며 표시 |
| `-W, --timeout <ms>` | 각 질의를 기다리는 시간 (기본값: 3000) |

질의는 시스템 DNS 서버로 UDP로 보내고, 응답이 UDP 한 패킷에 담기지 않을 만큼 크면 자동으로 TCP로 다시 묻습니다. 시스템에 쓸 수 있는 DNS 서버가 없으면(Windows에서 일부 VPN을 쓰면 `127.0.0.1`만 설정되는 경우가 있습니다) HTTPS로 공개 DNS-over-HTTPS 서버에 묻습니다. 레코드를 찾지 못하면 종료 코드는 1입니다.

`--compare`는 시스템 서버와 [Cloudflare](https://1.1.1.1), [Google](https://developers.google.com/speed/public-dns), [Quad9](https://www.quad9.net)에 같은 질문을 하고 답을 나란히 보여줍니다. 도메인을 바꾼 뒤 변경이 퍼졌는지 확인할 때 가장 빠릅니다. 답하지 않은 서버는 따로 알려 주고 비교에서는 빼며, 답한 서버들의 내용이 서로 다르면 종료 코드는 1입니다.

`--trace`는 `dig +trace`처럼 루트 서버에서 시작해 권한 서버까지 위임을 따라가며 각 단계의 네임서버와 응답 시간을 보여줍니다. 루트·권한 서버에 UDP 53으로 직접 물어보므로, 그 포트가 막힌 네트워크에서는 동작하지 않습니다.

### http

웹 서버가 어떻게 응답하는지 살펴봅니다. 상태 코드, 응답 헤더, 연결 단계별 소요 시간, 리다이렉션 경로, 권장 보안 헤더가 설정돼 있는지를 보여줍니다. 기본은 GET이지만 본문은 저장하지 않고 버리므로 큰 페이지에도 안전합니다.

```console
$ unt http example.com                      # 상태, 헤더, 시간
$ unt http http://example.com               # HTTPS로 가는 리다이렉션 추적
$ unt http example.com -I                   # GET 대신 HEAD
$ unt http example.com -c 5                 # 5번 요청해 응답 시간 비교
$ unt http api.example.com -H "Accept: application/json"
$ unt http api.example.com -X POST -d "a=1"
```

| 옵션 | 설명 |
| --- | --- |
| `-X, --method <method>` | 사용할 HTTP 메서드 (기본값: GET) |
| `-I, --head` | GET 대신 HEAD 전송 |
| `-H, --header <header...>` | 추가 요청 헤더, 예: `"Accept: text/html"` |
| `-d, --data <body>` | 요청 본문, `--method`가 없으면 POST |
| `--no-follow` | 리다이렉션을 따라가지 않음 |
| `--max-redirects <n>` | 따라갈 리다이렉션 횟수 (기본값: 10) |
| `-c, --count <n>` | 지정한 횟수만큼 요청해 응답 시간 요약 |
| `-W, --timeout <ms>` | 서버를 기다리는 시간 (기본값: 10000) |
| `-k, --insecure` | 인증서를 검증할 수 없어도 계속 진행 |
| `--no-http2` | HTTP/2를 제안하지 않음 |
| `--no-headers` | 응답 헤더 목록을 표시하지 않음 |

시간은 DNS 조회, TCP 연결, TLS 핸드셰이킹, 첫 바이트, 전체로 나눠 보여줍니다. 페이지가 느릴 때 원인이 DNS인지 핸드셰이킹인지 서버 자체인지 가장 빠르게 가릴 수 있습니다. HTTPS에서는 HTTP/2와 HTTP/1.1을 함께 제안하고 서버가 고른 쪽으로 요청하며, 실제로 쓴 버전을 표시합니다.

리다이렉션은 끝까지 따라가고 거친 주소마다 상태 코드와 이동할 곳을 출력하므로, `http://` → `https://`나 `www` 규칙을 확인하기 쉽습니다. 최종 상태가 4xx·5xx이거나 `--max-redirects`보다 리다이렉션이 많으면 종료 코드는 1입니다.

보안 헤더 점검은 `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`를 확인하고, 없는 헤더는 그것이 하는 일을 함께 설명합니다. CSP에 `frame-ancestors`가 있으면 `X-Frame-Options` 대신으로 인정합니다. 빠진 헤더는 알려 주기만 하고 종료 코드에는 영향을 주지 않습니다.

### cert

서버가 보내는 TLS 인증서를 보여줍니다. 누구에게 누가 발급했는지, 언제 만료되는지, 어떤 이름에 쓸 수 있는지, 물어본 호스트에 유효한지, 내 시스템이 신뢰하는지를 확인합니다. 만료되거나 자체 서명된 인증서도 거부하지 않고 이유와 함께 보여주므로 무엇이 잘못됐는지 알 수 있습니다.

```console
$ unt cert example.com                      # 서버 인증서
$ unt cert example.com --chain              # 중간·루트 인증서까지
$ unt cert example.com:8443                 # 다른 포트
$ unt cert mail.example.com --starttls smtp # 평문으로 시작하는 메일 서버
$ unt cert example.com --pem                # 인증서 원본
```

| 옵션 | 설명 |
| --- | --- |
| `-p, --port <port>` | 연결할 포트 (기본값: 443) |
| `--starttls <protocol>` | 평문으로 시작해 TLS로 전환 (`smtp`, `imap`, `pop3`, `ftp`) |
| `--chain` | 중간·루트 인증서까지 표시 |
| `--pem` | 인증서를 PEM 형식으로 출력 |
| `--expiry-days <days>` | 남은 일수가 이 값 이하면 경고 (기본값: 30) |
| `-W, --timeout <ms>` | 서버를 기다리는 시간 (기본값: 10000) |

기본으로는 서버 자신의 인증서만 보여줍니다. `--chain`을 주면 중간·루트 인증서와 각각의 만료일까지 보여주므로, 중간 인증서가 곧 만료되는 상황도 놓치지 않습니다.

남은 기간이 30일 이하면 경고만 하고 정상 종료합니다. 매일 자동으로 확인해도 문제가 생기기 전까지는 조용합니다. 실제로 만료된 뒤에만 종료 코드가 1이 됩니다. 경고 기준은 `--expiry-days`로 바꿀 수 있습니다.

이름 확인은 물어본 호스트를 인증서의 SAN과 비교하며, 와일드카드도 규격대로 처리합니다(`*.example.com`은 `www.example.com`에는 맞지만 `a.b.example.com`에는 맞지 않습니다). 신뢰 여부는 운영체제의 인증기관 목록으로 따로 확인하고, 실패하면 그 이유를 보여줍니다.

`--starttls`를 주면 평문으로 연결한 뒤 프로토콜이 정한 방식으로 TLS로 전환합니다. 메일 서버와 FTP 서버가 보통 이렇게 동작합니다. 이때 포트 기본값은 각 프로토콜의 일반 포트입니다. SMTP는 587, IMAP은 143, POP3는 110, FTP는 21입니다.

### whois

도메인, IP 대역, AS 번호를 누가 언제 등록했는지 조회합니다. 등록 기관의 RDAP 서버에 먼저 묻고, 아직 RDAP을 제공하지 않는 국가 도메인은 기존 WHOIS(43번 포트)로 조회합니다.

```console
$ unt whois google.com                   # 등록 기관, 날짜, 상태, 네임서버
$ unt whois https://www.naver.co.kr/     # URL과 서브도메인도 가능
$ unt whois 8.8.8.8                      # 네트워크 소유 기관과 신고 연락처
$ unt whois AS15169                      # AS 번호 소유 기관
$ unt whois example.com --raw            # 서버가 보낸 원본 응답
```

| 옵션 | 설명 |
| --- | --- |
| `-W, --timeout <ms>` | 서버마다 응답을 기다리는 시간 (기본값: 10000) |
| `--raw` | 서버가 보낸 원본 응답 출력 |

### ip

IP 주소가 어느 네트워크에 속하는지 보여줍니다. 호스트 이름(역방향 DNS), 그 주소를 광고하는 AS 번호와 BGP 대역([Team Cymru](https://www.team-cymru.com/ip-asn-mapping)), 등록된 소유 기관과 신고 연락처(RDAP), 그리고 `AWS · EC2 · ap-northeast-2`처럼 어느 클라우드의 주소인지가 나옵니다. 도메인을 넣으면 그 도메인의 모든 IPv4·IPv6 주소를 표로 보여줍니다. 위치는 조회하지 않습니다.

```console
$ unt ip 8.8.8.8          # 주소 하나의 자세한 정보
$ unt ip google.com       # 도메인의 모든 주소
$ unt ip google.com -6    # IPv6 주소만
```

| 옵션 | 설명 |
| --- | --- |
| `-W, --timeout <ms>` | 조회마다 응답을 기다리는 시간 (기본값: 10000) |
| `-4, --ipv4` / `-6, --ipv6` | 도메인의 IPv4 또는 IPv6 주소만 사용 |
| `--no-cloud` | 클라우드 판별을 건너뜀. 클라우드 IP 목록도 내려받지 않음 |
| `--refresh-clouds` | 하루를 기다리지 않고 지금 클라우드 IP 목록이 바뀌었는지 확인 |

사설·예약 주소는 외부 서비스로 보내지 않습니다. 조회 중 일부가 실패해도 나머지 정보는 경고와 함께 보여주고, 종료 코드는 1입니다.

호스트 이름과 AS 번호는 시스템 DNS 서버에 묻습니다. 시스템 DNS 서버에 직접 닿지 못하면(Windows에서 일부 VPN을 쓸 때 생깁니다) HTTPS로 공개 DNS-over-HTTPS 서버(dns.google, 안 되면 cloudflare-dns.com)에 대신 묻고, 사설 주소의 호스트 이름은 생략합니다.

클라우드는 각 업체가 공개하는 IP 대역 목록으로 판별합니다. `unt`는 목록이 처음 필요할 때 내려받아(모두 합쳐 약 8 MB) 캐시 폴더에 두고, 하루에 한 번 바뀌었는지 확인합니다. 바뀌지 않은 목록은 다시 받지 않습니다. 판별은 내 컴퓨터에서 목록과 맞춰 보는 방식이라 조회한 주소가 밖으로 나가지 않습니다. 어느 목록에도 없는 주소는 Cloud 줄이 나오지 않습니다.

| 업체 | 목록 | 보여주는 정보 |
| --- | --- | --- |
| AWS | [ip-ranges.json](https://ip-ranges.amazonaws.com/ip-ranges.json) | 서비스와 리전 |
| Azure | [서비스 태그](https://www.microsoft.com/en-us/download/details.aspx?id=56519) | 서비스 태그와 리전 |
| Google Cloud | [cloud.json](https://www.gstatic.com/ipranges/cloud.json) | 리전 |
| Google | [goog.json](https://www.gstatic.com/ipranges/goog.json) | Google 자체 서비스(검색, Gmail, 8.8.8.8). Google Cloud 주소가 아닐 때만 |
| Oracle | [public_ip_ranges.json](https://docs.oracle.com/en-us/iaas/tools/public_ip_ranges.json) | 태그와 리전 |
| Cloudflare | [IP 대역 API](https://api.cloudflare.com/client/v4/ips) | 업체 이름만 |
| DigitalOcean, Linode, Vultr | [DigitalOcean](https://www.digitalocean.com/geo/google.csv), [Linode](https://geoip.linode.com/), [Vultr](https://geofeed.constant.com/?csv)의 geofeed | 도시와 국가 |

이름은 목록에 적힌 그대로(`EC2`, `CLOUDFRONT`, `AppService`) 보여주므로 목록에서 찾아보거나 방화벽 규칙에 바로 쓸 수 있습니다. Alibaba Cloud나 Hetzner처럼 목록을 공개하지 않는 업체는 AS 이름으로만 알 수 있습니다.

목록은 Linux에서는 `$XDG_CACHE_HOME/unt`(없으면 `~/.cache/unt`), macOS에서는 `~/Library/Caches/unt`, Windows에서는 `%LOCALAPPDATA%\unt\cache`에 둡니다. 다른 폴더를 쓰려면 `UNT_CACHE_DIR`을 설정합니다. 목록을 새로 받지 못하면 전에 받아 둔 것을 씁니다. 받아 둔 것도 없으면 그 업체만 빼고 판별하며, 경고를 띄우고 종료 코드는 1입니다.

### asn

AS 번호가 지금 인터넷에서 어떻게 라우팅되는지 보여줍니다. AS 이름, 국가, 등록 기관과 함께 그 AS가 광고 중인 IPv4·IPv6 대역과 대역별 RPKI 유효성, 업스트림·피어·다운스트림으로 나눈 이웃 AS가 나옵니다. `whois AS15169`가 그 번호를 누가 등록했는지 보여준다면, `asn`은 그 번호가 BGP에서 무엇을 하는지 보여줍니다.

```console
$ unt asn AS15169          # 15169만 써도 됩니다
$ unt asn 8.8.8.8          # 이 주소를 광고하는 AS
$ unt asn AS4766 -6        # IPv6 대역만
$ unt asn AS15169 --all    # 모든 대역과 이웃
```

| 옵션 | 설명 |
| --- | --- |
| `-W, --timeout <ms>` | 요청마다 응답을 기다리는 시간 (기본값: 20000) |
| `-a, --all` | 모든 대역과 이웃을 보여줌 |
| `-y, --yes` | 묻지 않고 보여주는 모든 대역의 RPKI를 확인 |
| `--visibility` | RIS 피어 몇 곳이 이 AS를 보는지도 보여줌 (느림) |
| `-4, --ipv4` / `-6, --ipv6` | IPv4 또는 IPv6 대역만 보여줌 |

기본으로 주소 체계마다 가장 큰 대역 10개, 이웃 묶음마다 AS 경로에 가장 많이 나온 이웃 5개를 보여주고, 제목에 전체 개수를 적습니다. `--json`에도 같은 목록이 들어가며, 전부 필요하면 `--all`을 함께 씁니다.

**RPKI.** 대역마다 경로 원점 검증(RFC 6811) 결과를 보여줍니다. 그 AS의 ROA가 대역을 덮으면 `valid`, 대역을 덮는 ROA는 있지만 이 AS에 이 길이를 허락하는 것이 없으면 `invalid`, 덮는 ROA가 없으면 `not found`입니다. `asn`은 먼저 그 AS의 ROA를 한 번에 받아 대부분의 대역을 직접 판정합니다. 그 ROA가 덮지 않는 대역은 RIPEstat의 검증기에 하나씩 묻는데, 화면에 나오는 대역만 묻고 나머지는 `not checked`로 셉니다. `--all`이면 모든 대역을 확인합니다. 이때 요청이 500회를 넘으면 먼저 묻고(`--yes`면 묻지 않음), 파이프나 스크립트처럼 물을 수 없는 환경에서는 확인하지 않은 채로 둡니다.

**이웃.** 이웃 목록은 RIPE RIS가 모은 AS 경로에서 이 AS 바로 옆에 나온 AS입니다. 이웃이 업스트림(provider), 피어, 다운스트림(customer) 중 무엇인지는 BGP 데이터로 한 달에 한 번 관계를 추론하는 CAIDA AS Rank에서 가져옵니다. CAIDA에 관계가 없는 이웃은 미분류(Unclassified)로 보여줍니다.

**데이터를 보내는 곳.** `asn`은 AS 번호를 [RIPEstat Data API](https://stat.ripe.net/docs/data-api/)(라우팅과 RPKI)와 [CAIDA AS Rank API](https://api.asrank.caida.org/v2/docs)(관계와 이름)로 보냅니다. RIPEstat에는 이용 규칙에 따라 `sourceapp=uranus-nettools`로 앱을 밝히고, 동시에 8개까지만 요청합니다. 두 서비스 모두 키 없이 무료로 쓸 수 있습니다. RIPEstat [이용 약관](https://www.ripe.net/about-us/legal/ripestat-service-terms-and-conditions/)은 네트워크 분석, 모니터링, 디버깅, 연구 목적의 사용을 허용하지만 허가 없이 그 데이터로 상업용 제품을 만드는 것은 금지하고, CAIDA [이용 약관](https://www.caida.org/about/legal/aua/public_aua/)은 그 데이터를 쓴 출판물에 출처를 밝히도록 합니다. 국가, 등록 기관, 할당일은 `ip`처럼 Team Cymru에 DNS로 묻습니다. IP 주소를 넣으면 Team Cymru DNS로 그 주소의 AS를 찾은 뒤 RIPEstat과 CAIDA에는 AS 번호만 보냅니다. 사설·예약 주소와 AS 번호는 어디에도 보내지 않습니다. 조회 중 일부가 실패해도 나머지 정보는 경고와 함께 보여주고, 종료 코드는 1입니다.

`--visibility`는 RIS 피어 몇 곳이 이 AS를 보는지 RIPEstat에 묻습니다. RIPEstat이 이를 계산하는 데 10~40초씩 걸리는 일이 많아 기본으로는 묻지 않으며, 이 요청만은 60초(`-W`가 더 길면 그만큼)까지 기다립니다.

### geoip

IP 주소의 대략적인 위치를 보여줍니다. 국가, 지역, 도시, 좌표와 OpenStreetMap 링크, 시간대, 네트워크, 알려진 프록시·VPN인지가 나옵니다. 도메인을 넣으면 그 도메인의 모든 주소를 표로 보여줍니다.

```console
$ unt geoip 8.8.8.8
$ unt geoip google.com
```

| 옵션 | 설명 |
| --- | --- |
| `-W, --timeout <ms>` | 조회마다 응답을 기다리는 시간 (기본값: 10000) |
| `-4, --ipv4` / `-6, --ipv6` | 도메인의 IPv4 또는 IPv6 주소만 사용 |

위치는 [FreeIPAPI](https://freeipapi.com)에서 가져오고, 실패하면 [GeoJS](https://www.geojs.io)로 대신합니다. 둘 다 무료이고 API 키가 필요 없으며 상업적 이용도 허용합니다. 위치를 조회하려면 `geoip`가 주소를 이 서비스들로 보냅니다. 사설·예약 주소는 보내지 않습니다. 위치는 추정값이라 서비스마다 다를 수 있습니다.

### info

도메인이나 IP 주소의 정보를 한 번에 보여줍니다. 도메인은 등록 정보(등록 기관, 날짜, 네임서버)를 요약하고, 모든 주소를 호스트 이름, AS 번호, 소유 기관, 위치, 클라우드와 함께 표로 보여줍니다. IP 주소는 `ip`와 `geoip`의 내용을 합쳐서 보여줍니다.

```console
$ unt info google.com
$ unt info 8.8.8.8
$ unt info google.com --no-geo   # 주소를 위치 서비스로 보내지 않음
```

| 옵션 | 설명 |
| --- | --- |
| `-W, --timeout <ms>` | 조회마다 응답을 기다리는 시간 (기본값: 10000) |
| `--no-geo` | 위치 조회 생략 |
| `-4, --ipv4` / `-6, --ipv6` | 도메인의 IPv4 또는 IPv6 주소만 사용 |
| `--no-cloud` | 클라우드 판별을 건너뜀. 클라우드 IP 목록도 내려받지 않음 |
| `--refresh-clouds` | 하루를 기다리지 않고 지금 클라우드 IP 목록이 바뀌었는지 확인 |

클라우드는 [`ip`](#ip)와 같은 목록으로 판별합니다.

조회 중 일부가 실패해도 나머지 정보는 경고와 함께 보여주고, 종료 코드는 1입니다.

### local

이 컴퓨터의 네트워크 설정을 보여줍니다. 호스트 이름과 운영체제, 기본 게이트웨이, 설정된 DNS 서버, 그리고 어댑터마다 주소와 MAC 주소, 제조사를 표시합니다. 네트워크에 아무것도 묻지 않으므로 오프라인에서도 즉시 끝납니다.

```console
$ unt local            # 어댑터, 게이트웨이, DNS 서버
$ unt local --all      # 루프백·링크로컬·주소 없는 어댑터까지
$ unt local --public   # 공인 IP도 조회
```

| 옵션 | 설명 |
| --- | --- |
| `-a, --all` | 루프백·링크로컬·주소 없는 어댑터까지 표시 |
| `--public` | 공인 IP 주소를 외부 서비스에 조회 |
| `-W, --timeout <ms>` | 공인 IP 조회를 기다리는 시간 (기본값: 5000) |

기본으로는 실제 주소가 있는 어댑터만 보여주고, 루프백과 링크로컬 주소(`127.0.0.1`, `169.254.x.x`, `fe80::`)는 생략합니다. 가상 어댑터가 여러 개인 컴퓨터에서도 목록이 짧게 유지됩니다. `--all`을 주면 주소가 없는 어댑터까지 모두 보여줍니다.

제조사는 MAC 주소로 찾으며, sweep과 같은 내장 [IEEE OUI 등록부](https://standards.ieee.org/products-programs/regauth/)를 씁니다. 요즘 Wi-Fi 어댑터는 사생활 보호를 위해 무작위 MAC 주소를 쓰는 경우가 많고, 그런 주소는 제조사가 없어 `randomized`로 표시합니다.

기본 게이트웨이는 Node.js가 알려주지 않으므로 운영체제의 라우팅 표에서 읽습니다(Windows는 `route print`, Linux는 `ip route`, macOS는 `netstat -rn`). 숫자와 형식만 보고 해석하므로 라우팅 표가 번역돼 있어도 동작합니다.

밖으로 나가는 요청은 `--public`뿐입니다. [GeoJS](https://www.geojs.io)에 인터넷에서 보이는 내 주소를 물어봅니다. 이 옵션이 없으면 `local`은 어디에도 아무것도 보내지 않습니다. 조회가 실패하면 나머지 정보는 그대로 보여주고 종료 코드는 1입니다.

### conns

이 컴퓨터가 어떤 포트를 열어두고 있고 어떤 연결이 맺어져 있는지, 그리고 각 소켓을 어느 프로세스가 쓰는지 보여줍니다. "3306 포트는 누가 쓰고 있지?", "이 PC가 지금 어디와 통신하지?"에 답할 때 씁니다.

```console
$ unt conns                   # 수신 대기 포트와 연결
$ unt conns --listen          # 수신 대기 중인 포트만
$ unt conns -p 3306 --names   # 3306 포트를 쓰는 프로그램
$ unt conns --established --resolve
$ unt conns --udp
```

| 옵션 | 설명 |
| --- | --- |
| `-l, --listen` | 수신 대기 중인 소켓만 표시 |
| `-e, --established` | 실제로 연결된 소켓만 표시 |
| `-p, --port <port>` | 내 쪽이든 상대 쪽이든 이 포트를 쓰는 소켓만 표시 |
| `--tcp` / `--udp` | TCP만 또는 UDP만 표시 |
| `--names` | 소켓을 소유한 프로그램 이름 조회 |
| `--resolve` | 상대 주소의 호스트 이름 조회 |
| `-W, --timeout <ms>` | 각 시스템 명령을 기다리는 시간 (기본값: 10000) |

소켓 목록은 운영체제에서 가져옵니다(Windows `netstat -ano`, Linux `ss` 또는 `netstat`, macOS `netstat`과 `lsof`). Node.js는 소켓 목록을 알려주지 않기 때문입니다. 주소와 숫자만 읽으므로 출력이 번역돼 있어도 동작합니다.

프로세스 번호는 항상 보여줍니다. `--names`를 주면 프로그램 이름까지 찾는데, 이때 명령을 한 번 더 실행합니다(Windows는 `tasklist`, 그 외는 `ps`). 관리자 권한이 없으면 다른 사용자의 소켓은 프로세스 정보가 비어 있을 수 있고, 그래도 주소와 상태는 그대로 보여줍니다. 소유 프로세스가 없는 소켓(Windows는 이 경우를 0번으로 적습니다)은 칸을 비워 둡니다.

`--established`는 실제로 통신 중인 소켓만 뜻하므로 정리 중인 소켓(`TIME_WAIT`, `CLOSE_WAIT`)은 빠집니다. 그런 소켓도 옵션 없이 실행하면 그대로 나옵니다.

`--resolve`는 서로 다른 상대 주소마다 역방향 DNS로 이름을 찾고, 한 번에 최대 16개씩 조회합니다. 시스템 DNS에 닿지 못하는 환경에서는 `ip` 명령과 같은 방식으로 DNS-over-HTTPS로 넘어갑니다. 역방향 레코드가 없는 서버 주소가 많아 이름이 비어 있는 것은 정상입니다.

### traffic

인터페이스별로 지금 받는(RX)·보내는(TX) 속도를 `nload`나 `bmon`처럼 1초마다 갱신해 보여줍니다. "지금 뭔가 대역폭을 쓰고 있나?"를 확인할 때 씁니다.

```console
$ unt traffic                 # Ctrl+C까지 실시간 표시
$ unt traffic eth0            # 인터페이스 하나 (정확한 이름 또는 이름 일부)
$ unt traffic wsl -c 10       # 10번 재고 멈춤
$ unt traffic --bytes         # Mbps 대신 MB/s
$ unt traffic --packets       # 초당 패킷
$ unt traffic --errors        # 오류·드롭 수도 표시
$ unt traffic --json          # 5번 잰 뒤 스크립트용 JSON 출력
```

| 옵션 | 설명 |
| --- | --- |
| `-i, --interval <seconds>` | 측정 간격(초) (기본값: 1) |
| `-c, --count <n>` | 이만큼 재고 멈춤 (기본값: 터미널에서는 Ctrl+C까지, 그 외에는 5) |
| `-a, --all` | 루프백과 주소 없는 인터페이스도 표시 |
| `--bytes` | 초당 비트 대신 초당 바이트(kB/s, MB/s)로 표시 |
| `--packets` | 초당 비트 대신 초당 패킷으로 표시 |
| `--errors` | 측정하는 동안 생긴 오류·드롭 수 열 추가 |

터미널에서는 표를 간격마다 제자리에서 다시 그립니다. 인터페이스마다 RX와 TX 두 줄이고, 마지막 구간의 속도(NOW), 시작부터의 평균·최대, 최근 속도를 그린 스파크라인을 보여줍니다. `Ctrl+C`로 멈추면 실시간 표가 NOW 대신 주고받은 총량(TOTAL)을 넣은 최종 표로 바뀝니다. 출력을 파이프나 파일로 보내거나 `--json`을 주면 5번(또는 `-c`만큼) 잰 뒤 최종 표를 한 번 출력합니다.

속도는 SI 단위(1 kbps = 1000 bit/s)입니다. 스파크라인의 가장 높은 막대는 적어도 100 kbps를 뜻하므로, 쉬고 있는 인터페이스의 잔잔한 통신은 막대를 채우지 않고 바닥에 머뭅니다.

기본으로는 `local`과 같은 기준으로 실제 주소가 있는 인터페이스만 보여주고, `--all`이면 루프백을 비롯한 나머지도 모두 보여줍니다. 인자로 준 이름은 대소문자를 가리지 않고 맞춥니다. 정확히 같은 이름이 있으면 그 인터페이스만, 없으면 이름에 그 글자가 들어 있는 인터페이스를 모두 보여주므로 `unt traffic wsl`로 `vEthernet (WSL (Hyper-V firewall))`을 고를 수 있습니다. 이름으로 고른 인터페이스는 주소가 없어도 보여줍니다. 측정 중에 새로 생긴 인터페이스(VPN 연결 등)는 다음 갱신부터 표에 들어가고, 사라진 인터페이스는 줄을 남긴 채 현재 속도를 `-`로 표시합니다.

`--errors`는 시작한 뒤로 깨져서 들어온 패킷(ERRORS)과 시스템이 버린 패킷(DROPS)을 셉니다. 드롭은 이 컴퓨터가 쓰지 않는 프로토콜의 패킷처럼 무해한 이유로도 늘어나니 참고로만 보세요. 깨진 패킷은 대개 케이블 불량, 전파 간섭, 드라이버 문제를 뜻하므로 `--errors`가 없어도 경고합니다. macOS는 받기 드롭을 알려주지 않아 그 칸은 `-`입니다.

카운터는 운영체제에서 읽습니다. Node.js가 이 값을 알려주지 않기 때문입니다. Linux는 `/proc/net/dev`, macOS는 `netstat -ibnd`, Windows는 .NET 네트워크 인터페이스 통계를 쓰고, Windows에서는 측정하는 동안 PowerShell 프로세스 하나를 띄워 두고 읽습니다(PowerShell은 시작에만 0.3초쯤 걸려서 매번 새로 띄우지 않습니다). 관리자 권한이 필요 없고 아무 데도 데이터를 보내지 않습니다. 어느 프로그램이 대역폭을 쓰는지는 다루지 않습니다. Linux와 Windows에서는 프로세스별 사용량을 읽는 데 관리자 권한이 필요하기 때문입니다. 연결을 연 프로그램은 `unt conns --names`로 볼 수 있습니다.

JSON은 표시 옵션과 상관없이 속도를 초당 비트와 초당 패킷으로, 총량을 바이트와 패킷 수로 주고, 회차마다 잰 값도 함께 담습니다. 시스템이 알려주지 않는 값은 `null`입니다.

측정이 끝나거나 Ctrl+C로 멈추면 종료 코드는 0이고, 준 이름에 맞는 인터페이스가 없거나 카운터를 읽지 못하면 1입니다.

### version

설치된 버전과 플랫폼, `unt`를 설치한 방식을 보여줍니다. `--check`를 주면 GitHub에 더 새 릴리스가 있는지도 묻고, 있으면 설치한 방식에 맞는 업데이트 명령과 릴리스 노트 링크를 보여줍니다.

```console
$ unt version                   # 버전, 플랫폼, 설치 방식
$ unt version --check           # GitHub에서 새 릴리스도 확인
$ unt version --check --json    # 스크립트용: updateAvailable과 업데이트 명령
```

| 옵션 | 설명 |
| --- | --- |
| `--check` | GitHub에 최신 릴리스를 묻고 업데이트 방법을 보여줌 |

`--check`가 없으면 `version`은 어디에도 아무것도 보내지 않고, `unt`가 스스로 업데이트를 확인하는 일도 없습니다. `--check`는 GitHub API(`api.github.com`)에 요청을 한 번 보내고 답을 10초까지 기다립니다. GitHub는 로그인하지 않은 요청을 IP 주소마다 한 시간에 60번까지 받아 주며, 이 한도에 걸리면 언제 다시 시도하면 되는지 알려 줍니다. 아래 설치 방식들이 모두 정식 릴리스만 받으므로 정식 릴리스만 알립니다.

GitHub에 닿지 못하거나 예상과 다른 답을 받을 때만 종료 코드가 1입니다. 새 버전이 있어도 0이므로, 스크립트에서는 `--json`의 `updateAvailable`을 읽으세요.

설치 방식은 패키지 관리자를 실행하지 않고, 실행 파일이 놓인 곳으로 알아냅니다.

| 설치 방식 | 알아보는 방법 | 보여주는 업데이트 명령 |
| --- | --- | --- |
| apt | `/usr/bin/unt`, dpkg에 등록됨, 저장소가 켜져 있음 | `sudo apt update && sudo apt install --only-upgrade unt` |
| `.deb` 파일 | `/usr/bin/unt`, dpkg에 등록됨, 저장소 없음 | 새 `.deb`를 받아 `sudo apt install ./unt_<버전>_<아키텍처>.deb` |
| Homebrew | `…/Cellar/unt/<버전>/bin/unt` | `brew upgrade unt` |
| winget | `…\WinGet\Packages\…` 또는 `…\WinGet\Links\…` | `winget upgrade JAEJUN090210.UranusNetTools` |
| 설치 스크립트 | `~/.local/bin/unt`, `/usr/local/bin/unt`, `%LOCALAPPDATA%\Programs\unt\unt.exe` | 같은 설치 스크립트 명령 (`/usr/local/bin`이면 `sudo`) |
| 그 밖 | | 이 플랫폼용 압축 파일 주소와 바꿀 파일 |

`apt-mark hold`로 고정한 패키지나 버전을 고정한 `unt@<버전>` formula는 그렇다고 표시하고, 업데이트 명령이 고정을 먼저 풀거나 formula를 바꿉니다. winget은 Microsoft가 검토한 뒤에야 새 버전을 내주므로 릴리스 후 며칠 걸릴 수 있습니다.

## 설치

`unt`는 Node.js를 함께 담은 실행 파일 하나라서 따로 설치할 것이 없습니다. Windows 10 이상(x64), macOS 13.5 이상(Apple 실리콘, Intel), glibc 2.28 이상인 Linux(x64, arm64)에서 동작합니다.

| 플랫폼 | 설치 방법 |
| --- | --- |
| Linux, macOS | [설치 스크립트](#설치-스크립트) |
| Windows | [설치 스크립트](#설치-스크립트), winget(준비 중) |
| Ubuntu, Debian | [apt](#apt-ubuntu-debian) |
| macOS | [Homebrew](#homebrew-macos) |
| 모든 플랫폼 | [직접 내려받기](#직접-내려받기) |

새 버전이 나왔는지, 가진 것을 어떻게 업데이트하는지는 언제든 `unt version --check`로 확인할 수 있습니다.

### 설치 스크립트

Linux와 macOS:

```console
$ curl -fsSL https://jaejun090210.github.io/Uranus-NetTools/install.sh | sh
```

Windows(PowerShell):

```console
> irm https://jaejun090210.github.io/Uranus-NetTools/install.ps1 | iex
```

스크립트는 최신 릴리스에서 운영체제와 CPU에 맞는 파일을 골라 `SHA256SUMS`로 검사한 뒤, 관리자 권한 없이 설치합니다.

- **Linux, macOS**: `~/.local/bin/unt`에 설치합니다(root로 실행하면 `/usr/local/bin/unt`). 이 폴더가 `PATH`에 없으면 쓰고 있는 셸의 설정 파일(`~/.zshrc`, `~/.bashrc`, macOS의 `~/.bash_profile`, fish의 `conf.d`, 그 밖에는 `~/.profile`)에 한 줄을 넣으므로, 설치 후 새 터미널을 여세요.
- **Windows**: `%LOCALAPPDATA%\Programs\unt\unt.exe`에 설치하고 사용자 `PATH`에 추가합니다. 설치한 창에서 바로 쓸 수 있습니다.

다시 실행하면 업데이트되고, 실행 파일을 지우면 삭제됩니다. 아래 환경 변수로 동작을 바꿀 수 있습니다.

| 변수 | 효과 |
| --- | --- |
| `UNT_VERSION` | 최신 버전 대신 이 버전을 설치. 예: `1.0.1` |
| `UNT_INSTALL_DIR` | 이 폴더에 설치 |
| `UNT_NO_MODIFY_PATH` | `1`이면 `PATH`와 셸 설정 파일을 건드리지 않음 |

```console
$ curl -fsSL https://jaejun090210.github.io/Uranus-NetTools/install.sh | UNT_VERSION=1.0.1 sh
> $env:UNT_VERSION = '1.0.1'; irm https://jaejun090210.github.io/Uranus-NetTools/install.ps1 | iex
```

### apt (Ubuntu, Debian)

저장소와 서명 키를 한 번 등록한 뒤 설치합니다.

```console
$ sudo install -d -m 0755 /etc/apt/keyrings
$ curl -fsSL https://jaejun090210.github.io/Uranus-NetTools/apt/uranus-nettools.gpg | sudo tee /etc/apt/keyrings/uranus-nettools.gpg > /dev/null
$ echo "deb [signed-by=/etc/apt/keyrings/uranus-nettools.gpg] https://jaejun090210.github.io/Uranus-NetTools/apt stable main" | sudo tee /etc/apt/sources.list.d/uranus-nettools.list
$ sudo apt update
$ sudo apt install unt
```

새 버전은 `sudo apt upgrade`로 받습니다. amd64와 arm64용 패키지가 있고, Ubuntu 20.04와 Debian 11 이후 버전에 설치됩니다.

저장소에는 최근 10개 버전이 남아 있고 `apt list -a unt`로 볼 수 있습니다. 이 가운데 하나를 설치하려면 버전을 붙입니다. 패키지를 고정(hold)해 두면 `sudo apt-mark unhold unt`를 할 때까지 `sudo apt upgrade`가 바꾸지 않습니다.

```console
$ sudo apt install unt=1.0.1
$ sudo apt-mark hold unt
```

### Homebrew (macOS)

```console
$ brew install jaejun090210/tap/unt
```

새 버전은 `brew upgrade`로 받습니다.

릴리스마다 그 버전에 고정한 formula `unt@<버전>`도 함께 올라가고, `brew upgrade`는 이 formula를 바꾸지 않습니다. 같은 `unt` 명령을 설치하므로 다른 버전이 있으면 먼저 지웁니다.

```console
$ brew uninstall unt
$ brew install jaejun090210/tap/unt@1.0.1
```

### 직접 내려받기

[릴리스](https://github.com/JAEJUN090210/Uranus-NetTools/releases/latest)마다 아래 파일이 올라갑니다.

| 플랫폼 | 파일 |
| --- | --- |
| Windows x64 | `unt-<버전>-windows-x64.zip` |
| macOS Apple 실리콘 | `unt-<버전>-macos-arm64.tar.gz` |
| macOS Intel | `unt-<버전>-macos-x64.tar.gz` |
| Linux x64 | `unt-<버전>-linux-x64.tar.gz`, `unt_<버전>_amd64.deb` |
| Linux arm64 | `unt-<버전>-linux-arm64.tar.gz`, `unt_<버전>_arm64.deb` |

압축 파일에는 `unt` 실행 파일(Windows는 `unt.exe`)과 라이선스, 함께 담긴 Node.js와 라이브러리의 라이선스가 들어 있습니다. 압축을 풀고 실행 파일을 `PATH`에 있는 폴더로 옮기세요. 모든 파일의 체크섬은 `SHA256SUMS`에 있습니다.

실행 파일에 코드 서명을 하지 않았기 때문에 처음 실행할 때 막힐 수 있습니다.

- **Windows**: SmartScreen이 "Windows의 PC 보호" 창을 띄우면 **추가 정보**를 누른 뒤 **실행**을 누르세요. PowerShell에서 `Unblock-File .\unt.exe`로 내려받은 파일 표시를 한 번 지워도 됩니다. 설치 스크립트로 설치했다면 해당하지 않습니다.
- **macOS**: 브라우저로 받은 파일은 공증을 받지 않았다는 이유로 Gatekeeper가 열지 않습니다. `xattr -d com.apple.quarantine unt`로 내려받은 파일 표시를 한 번 지우세요. Homebrew나 설치 스크립트로 설치했거나 `curl`로 받은 파일은 해당하지 않습니다.

## 소스에서 빌드하기

Node.js 22.13 이상이 필요합니다.

```console
$ git clone https://github.com/JAEJUN090210/Uranus-NetTools.git
$ cd Uranus-NetTools
$ npm install
$ npm run build
$ node dist/unt.cjs --help
```

빌드 후 `npm link`를 실행하면 어디서나 `unt` 명령을 쓸 수 있습니다. 지금 쓰는 플랫폼용 단독 실행 파일이 필요하면 `npm run build` 다음에 `npm run build:sea`를 실행하세요. `dist/sea`에 만들어집니다.

## 책임 있는 사용

스캔과 탐지 도구를 내가 관리하지 않는 시스템에 사용하면 네트워크 장애를 일으키거나 법과 정책을 위반할 수 있습니다. 직접 소유했거나 명시적으로 허가받은 호스트와 네트워크에만 사용하세요.

## 기여하기

기여를 환영합니다. 이슈나 PR을 올리기 전에 아래 문서를 읽어주세요.

- [CONTRIBUTING.md](CONTRIBUTING.md): 개발 프로세스, 이슈와 라벨, 브랜치, PR, 버전 규칙
- [COMMIT_CONVENTION.md](COMMIT_CONVENTION.md): 커밋 메시지 규칙

## 라이선스

Copyright (C) 2026 JAEJUN JEON

Uranus-NetTools는 [GNU General Public License v3.0](LICENSE)에 따라 배포되는 자유 소프트웨어입니다.
