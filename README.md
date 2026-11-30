# Uranus-NetTools

**CLI-based Network Toolkit Powered by Uranus**

English | [한국어](README.ko.md)

[![CI](https://github.com/JAEJUN090210/Uranus-NetTools/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/JAEJUN090210/Uranus-NetTools/actions/workflows/ci.yml)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

Uranus-NetTools (`unt`) is a cross-platform command-line network toolkit. It bundles everyday diagnostic, scanning, and lookup tools behind one consistent interface: run a single command, or drop into an interactive shell. Built with TypeScript on Node.js.

## Features

| Category | Tools |
| --- | --- |
| **Diagnostics** | Ping (system ICMP or TCP handshake), call quality (MOS) estimate, traceroute, TCP port connectivity check, latency measurement |
| **Scanning** | TCP connect port scan, LAN host discovery (subnet sweep), service banner grabbing |
| **Lookup** | DNS records (A, AAAA, MX, TXT, ...), WHOIS, IP geolocation, ASN and cloud provider, AS routing and RPKI, HTTP headers, TLS certificates |
| **Local info** | Network interfaces and addresses, public IP, default gateway, active connections and listening ports, live bandwidth per interface |

- **Two ways to run**: one-shot subcommands for scripts and pipes, or an interactive shell with history.
- **Human and machine friendly**: colored tables by default, `--json` for scripting.
- **No admin rights for ping**: uses the system `ping` command or a TCP handshake instead of raw sockets.
- **Cross-platform**: Windows, Linux, and macOS.

## Usage (preview)

```console
$ unt ping google.com
$ unt scan 192.168.0.1 -p 1-1024
$ unt dns example.com --type MX
$ unt local

$ unt
unt ❯ ping 8.8.8.8
unt ❯ exit
```

### Global options

| Option | Description |
| --- | --- |
| `--json` | Print results as JSON for scripts |
| `-q, --quiet` | Print results only, without hints |
| `--verbose` | Print details such as the system commands being run |
| `-V, --version` | Print the version number ([`unt version`](#version) shows more) |
| `-h, --help` | Show help |

Colors turn off automatically when the output is not a terminal or the `NO_COLOR` environment variable is set.

### Interactive shell

Run `unt` without arguments to open an interactive shell. Every command works the same way as on the command line.

- `Tab` completes command names and options.
- `help [command]` shows help, `clear` clears the screen, and `exit` or `quit` leaves the shell.
- `Ctrl+C` cancels the running command without leaving the shell. Press it twice on an empty line, or press `Ctrl+D`, to quit.

## Commands

### ping

Checks whether hosts respond and how fast. ICMP uses the system `ping` command, so no admin rights are needed. Where ICMP is blocked, `--tcp` measures the TCP handshake time instead.

```console
$ unt ping google.com                    # 4 probes
$ unt ping google.com -t                 # until Ctrl+C
$ unt ping example.com --tcp             # TCP port 443
$ unt ping example.com -p 22             # TCP port 22
$ unt ping google.com 1.1.1.1 8.8.8.8    # compare hosts in a table
$ unt ping google.com --mos              # call quality score (20 probes)
```

| Option | Description |
| --- | --- |
| `-c, --count <n>` | Probes per host (default: 4, or 20 with `--mos`) |
| `-t, --continuous` | Keep pinging until Ctrl+C |
| `-i, --interval <seconds>` | Seconds between probes (default: 1) |
| `-W, --timeout <ms>` | Time to wait for each reply (default: 2000) |
| `--tcp` | Measure the TCP handshake time instead of ICMP |
| `-p, --port <port>` | TCP port, implies `--tcp` (default: 443) |
| `-4, --ipv4` / `-6, --ipv6` | Use IPv4 or IPv6 only |
| `--mos` | Estimate voice call quality (MOS) from latency, jitter and loss |

The summary shows loss, min/avg/max, jitter, p95 and a sparkline of the response times. The exit code is 1 when a host gets no reply at all.

`--mos` adds an estimated call quality score to the summary, and a MOS column to the comparison table, to answer "will calls (or games) work well on this connection?". The score is a MOS (mean opinion score) from 1 to 4.5, calculated with the simplified ITU-T G.107 E-model that many network monitoring tools use:

- effective latency = average round-trip time + 2 × jitter + 10 ms
- R = 93.2 − effective latency / 40, or 93.2 − (effective latency − 120) / 10 from 160 ms on
- R is lowered by 2.5 for each percent of loss
- MOS = 1 + 0.035 R + 0.000007 R (R − 60) (100 − R)

The rating next to the score follows the R ranges of ITU-T G.109: `excellent` (R 90 and above), `good` (80), `fair` (70), `poor` (60) and `bad`.

The score is an estimate, not a measurement of a real call. A call sends about 50 UDP packets a second, and its quality also depends on the codec and the jitter buffer, while ping sends one probe a second. The formula counts the whole round-trip time as delay, so it is strict with distant hosts. Games are even more sensitive to round-trip time and jitter than calls, so check those numbers as well. Without `-c`, `--mos` sends 20 probes because a few samples give an unsteady score, and a note appears when fewer than 20 probes were sent. A host that never replies gets no score (`null` in JSON). With `--tcp`, the score comes from TCP handshake times. `--verbose` shows how each score was calculated, and `--json` adds `"mos": { "score", "r", "rating" }` to each host.

### trace

Shows each router on the way to a host and how long it takes to reply. It runs the system `tracert` (Windows) or `traceroute` (macOS, Linux), and falls back to `tracepath` on Linux distributions without traceroute.

```console
$ unt trace google.com          # with host names
$ unt trace google.com -n       # IP addresses only, faster
$ unt trace 1.1.1.1 -m 15       # stop after 15 hops
$ unt trace google.com --watch  # keep measuring every hop, like mtr (Ctrl+C to stop)
$ unt trace google.com -c 20    # measure 20 rounds, then print the table
```

| Option | Description |
| --- | --- |
| `-m, --max-hops <n>` | Maximum number of hops (default: 30) |
| `-W, --timeout <ms>` | Time to wait for each reply (default: 2000) |
| `-n, --numeric` | Show IP addresses only, without looking up host names |
| `-4, --ipv4` / `-6, --ipv6` | Use IPv4 or IPv6 only |
| `--watch` | Keep measuring every hop and update the table live |
| `-c, --count <rounds>` | Rounds to measure in watch mode, implies `--watch` |
| `-i, --interval <seconds>` | Seconds between rounds in watch mode (default: 1), implies `--watch` |

Each hop is printed as soon as it finishes. The exit code is 1 when the host is not reached.

With `--watch`, the route is found once and then every hop is pinged each round, the way Windows' `pathping` works, and the table shows loss, last, average, best and worst times per hop. Routers often answer pings slowly or not at all while still forwarding traffic, so loss at a middle hop only matters when it carries on to the hops after it.

### scan

Finds the open TCP ports of a host. It opens a full TCP connection to each port (a connect scan), so it needs no admin rights. By default it checks the 1000 ports that [Nmap](https://nmap.org) scans by default, 500 at a time.

```console
$ unt scan 192.168.0.1                # the 1000 most common ports
$ unt scan 192.168.0.1 -p 22,80,443   # only these ports
$ unt scan 192.168.0.1 -p 1-1024      # a range
$ unt scan 192.168.0.1 -p -           # every port (1-65535)
$ unt scan 192.168.0.1 --banner       # also show what each service says about itself
$ unt scan 192.168.0.1 --all          # also list the closed and filtered ports
```

| Option | Description |
| --- | --- |
| `-p, --ports <list>` | Ports to scan, such as `22,80,443`, `1-1024` or `-` for all (default: the 1000 most common ports) |
| `-a, --all` | Show closed and filtered ports too |
| `-b, --banner` | Read what each open port says about itself |
| `-y, --yes` | Scan a public address without asking |
| `-W, --timeout <ms>` | Time to wait for each port (default: 1500) |
| `--concurrency <n>` | Ports to try at the same time (default: 500) |
| `-4, --ipv4` / `-6, --ipv6` | Use IPv4 or IPv6 only |

A port is **open** when it accepts the connection, **closed** when the host refuses it, and **filtered** when nothing answers in time, usually because a firewall drops the connection. The table lists the open ports and the summary counts the rest. Press Ctrl+C to stop early and see what was found so far.

With `--banner`, `scan` waits for the greeting that services such as SSH, FTP and SMTP send first. If there is none, it sends an HTTP `HEAD` request and shows the status line and the `Server` header. It also tries TLS, so HTTPS on unusual ports shows up with its TLS version, and MySQL servers show their version.

Scanning a public address (anything outside the private, loopback and other reserved ranges) asks for confirmation first, because the host may belong to someone else. Pass `--yes` to skip the question in scripts; without a terminal to ask, `scan` refuses public addresses unless `--yes` is given. See [Responsible use](#responsible-use).

The default port list is the one Nmap uses for `--top-ports 1000`, computed from the frequency data in Nmap's `nmap-services`. Service names come from the [IANA port registry](https://www.iana.org/assignments/service-names-port-numbers/).

### sweep

Finds the active hosts on a local network. It pings each address (ICMP), tries a few common TCP ports for hosts that do not answer pings, and reads the operating system's ARP table to pick up hosts that stay silent but are still present. It needs no admin rights.

```console
$ unt sweep                      # the subnet this computer is on
$ unt sweep 192.168.0.0/24       # a specific network
$ unt sweep 192.168.0.1-50       # a range
$ unt sweep 10.0.0.0/24 --no-hostnames   # skip name lookups, faster
```

| Option | Description |
| --- | --- |
| `-W, --timeout <ms>` | Time to wait for each probe (default: 1000) |
| `--concurrency <n>` | Hosts to probe at the same time (default: 64) |
| `--no-hostnames` | Do not look up host names (faster) |
| `-y, --yes` | Sweep a public range without asking |

Run without a range to sweep the subnet this computer is on. Give a CIDR block (`192.168.0.0/24`), a range (`192.168.0.1-50` or `192.168.0.1-192.168.0.50`) or a single address. A sweep covers up to 65,536 addresses (a `/16`); split larger networks into several runs.

Each host is shown with its name, MAC address, vendor and response time. Host names come from reverse DNS, NetBIOS (mostly Windows PCs) and mDNS (`.local` names used by Apple devices, printers and the like), whichever answers first. The MAC address and vendor are read from the ARP table, so they appear only for hosts on the same LAN; the vendor is looked up from the [IEEE OUI registry](https://standards.ieee.org/products-programs/regauth/), which is bundled, so it works offline. Devices that use a random (privacy) MAC address have no vendor.

Sweeping a public range (anything outside the private, loopback and other reserved ranges) asks for confirmation first, because the hosts may belong to someone else. Pass `--yes` to skip the question in scripts; without a terminal to ask, `sweep` refuses public ranges unless `--yes` is given. See [Responsible use](#responsible-use). Press Ctrl+C to stop early and see what was found so far.

### dns

Looks up the DNS records of a domain. Without `--type` it asks for the records people usually want (A, AAAA, CNAME, MX, NS, TXT, SOA and CAA) at once and shows each one with its TTL. Give it an IP address to do a reverse (PTR) lookup.

```console
$ unt dns example.com                  # the main records
$ unt dns example.com -t MX -t TXT     # only these types
$ unt dns 8.8.8.8                      # reverse lookup
$ unt dns example.com --server 9.9.9.9 # ask a specific server
$ unt dns example.com --compare        # compare several servers
$ unt dns example.com --trace          # follow the delegation from the root
```

| Option | Description |
| --- | --- |
| `-t, --type <types...>` | Record types to ask for (default: the main records) |
| `-s, --server <address>` | IP address of the DNS server to ask instead of the system one |
| `--compare` | Compare the answers of the system and public DNS servers |
| `--trace` | Follow the delegation from the root servers down |
| `-W, --timeout <ms>` | Time to wait for each query (default: 3000) |

Queries go to the system's DNS server over UDP, and fall back to TCP automatically when an answer is too big to fit in one UDP packet. When the system has no usable DNS server (this happens with some VPNs on Windows, where only `127.0.0.1` is configured), the lookups go over HTTPS to a public DNS-over-HTTPS resolver instead. The exit code is 1 when no records are found.

`--compare` asks the system server and [Cloudflare](https://1.1.1.1), [Google](https://developers.google.com/speed/public-dns) and [Quad9](https://www.quad9.net) the same question and puts the answers side by side, which is the quickest way to see whether a change has propagated yet. Servers that do not answer are reported separately and left out of the comparison. The exit code is 1 when the servers that answered disagree.

`--trace` starts at the root servers and follows each delegation down to the authoritative server, the way `dig +trace` does, showing the name servers and timing of every step. It asks the root and authoritative servers directly over UDP port 53, so it does not work on networks that block that.

### http

Checks what a web server answers: the status code, the response headers, how long each step of the connection took, where redirects lead, and which recommended security headers are set. It sends a GET by default and throws the body away, so it is safe to use on large pages.

```console
$ unt http example.com                      # status, headers, timing
$ unt http http://example.com               # follow the redirect to HTTPS
$ unt http example.com -I                   # HEAD instead of GET
$ unt http example.com -c 5                 # request 5 times and compare timing
$ unt http api.example.com -H "Accept: application/json"
$ unt http api.example.com -X POST -d "a=1"
```

| Option | Description |
| --- | --- |
| `-X, --method <method>` | HTTP method to use (default: GET) |
| `-I, --head` | Send HEAD instead of GET |
| `-H, --header <header...>` | Extra request header, such as `"Accept: text/html"` |
| `-d, --data <body>` | Request body, implies POST unless `--method` is given |
| `--no-follow` | Do not follow redirects |
| `--max-redirects <n>` | How many redirects to follow (default: 10) |
| `-c, --count <n>` | Request this many times and summarize the timing |
| `-W, --timeout <ms>` | Time to wait for the server (default: 10000) |
| `-k, --insecure` | Carry on even if the certificate cannot be verified |
| `--no-http2` | Do not offer HTTP/2 |
| `--no-headers` | Do not list the response headers |

The timing is broken down into DNS lookup, TCP connection, TLS handshake, first byte and total, which is the quickest way to see whether a slow page is slow because of DNS, the handshake or the server itself. Over HTTPS the connection offers both HTTP/2 and HTTP/1.1 and uses whichever the server picks, and the version actually used is shown.

Redirects are followed to the end and every hop is printed with its status and target, so `http://` to `https://` and `www` rules are easy to check. The exit code is 1 when the final status is 4xx or 5xx, or when there were more redirects than `--max-redirects` allows.

The security header check looks for `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` and `Permissions-Policy`, and explains what each missing one would do. A `frame-ancestors` rule in the CSP counts in place of `X-Frame-Options`. Missing headers are reported but do not change the exit code.

### cert

Shows the TLS certificate a server sends: who it was issued to and by, when it expires, which names it covers, whether it is valid for the host you asked about, and whether your system trusts it. Expired and self-signed certificates are shown with the reason rather than refused, so you can see what is wrong.

```console
$ unt cert example.com                      # the server certificate
$ unt cert example.com --chain              # the intermediate and root ones too
$ unt cert example.com:8443                 # another port
$ unt cert mail.example.com --starttls smtp # a mail server that starts in plain text
$ unt cert example.com --pem                # the certificate itself
```

| Option | Description |
| --- | --- |
| `-p, --port <port>` | Port to connect to (default: 443) |
| `--starttls <protocol>` | Upgrade a plain connection first (`smtp`, `imap`, `pop3`, `ftp`) |
| `--chain` | Show the intermediate and root certificates too |
| `--pem` | Print the certificate in PEM form |
| `--expiry-days <days>` | Warn when fewer days than this are left (default: 30) |
| `-W, --timeout <ms>` | Time to wait for the server (default: 10000) |

By default only the server's own certificate is shown; `--chain` adds the intermediate and root certificates with their own expiry dates, which is how you catch an intermediate that is about to lapse.

A certificate with 30 days or fewer left is reported as a warning but still succeeds, so a daily check stays quiet until it matters. The exit code is 1 only once the certificate has actually expired. Use `--expiry-days` to move the warning threshold.

The name check compares the host you asked about against the certificate's subject alternative names, including wildcards (`*.example.com` covers `www.example.com` but not `a.b.example.com`). Trust is reported separately, using your operating system's certificate authorities, with the reason when it fails.

With `--starttls`, the connection starts in plain text and is upgraded the way the protocol requires, which is how mail and FTP servers usually work. The port then defaults to the usual one for that protocol: 587 for SMTP, 143 for IMAP, 110 for POP3 and 21 for FTP.

### whois

Looks up who registered a domain, an IP address block or an AS number, and when. It asks the registry's RDAP server first and falls back to classic WHOIS (port 43) for country domains that do not offer RDAP yet.

```console
$ unt whois google.com                   # registrar, dates, status, name servers
$ unt whois https://www.naver.co.kr/     # URLs and subdomains work too
$ unt whois 8.8.8.8                      # network owner and abuse contact
$ unt whois AS15169                      # owner of an AS number
$ unt whois example.com --raw            # the server's original response
```

| Option | Description |
| --- | --- |
| `-W, --timeout <ms>` | Time to wait for each server (default: 10000) |
| `--raw` | Print the server's original response |

### ip

Shows which network an IP address belongs to: its host name (reverse DNS), the AS number and BGP prefix that announce it (from [Team Cymru](https://www.team-cymru.com/ip-asn-mapping)), the registered owner and abuse contact (RDAP), and the cloud it belongs to, such as `AWS · EC2 · ap-northeast-2`. Give it a domain to see every IPv4 and IPv6 address of that domain in a table. It does not look up locations.

```console
$ unt ip 8.8.8.8          # details of one address
$ unt ip google.com       # every address of a domain
$ unt ip google.com -6    # only the IPv6 addresses
```

| Option | Description |
| --- | --- |
| `-W, --timeout <ms>` | Time to wait for each lookup (default: 10000) |
| `-4, --ipv4` / `-6, --ipv6` | Use only the IPv4 or IPv6 addresses of a domain |
| `--no-cloud` | Skip cloud detection, so no cloud IP lists are downloaded |
| `--refresh-clouds` | Check the cloud IP lists for updates now instead of once a day |

Private and reserved addresses are never sent to outside services. If one of the lookups fails, the others are still shown with a warning and the exit code is 1.

Host names and AS numbers are looked up through the system's DNS servers. When those cannot be reached directly (this happens with some VPNs on Windows), the lookups go over HTTPS to public DNS-over-HTTPS resolvers (dns.google, then cloudflare-dns.com) instead, and private addresses are shown without host names.

The cloud comes from the IP range lists that these providers publish. `unt` downloads them the first time it needs them (about 8 MB in all), keeps them in a cache folder and checks once a day whether they have changed; a list that has not changed is not downloaded again. The address itself is never sent anywhere for this: it is matched against the lists on your computer. An address that is in none of the lists gets no Cloud line.

| Provider | List | Shows |
| --- | --- | --- |
| AWS | [ip-ranges.json](https://ip-ranges.amazonaws.com/ip-ranges.json) | Service and region |
| Azure | [Service tags](https://www.microsoft.com/en-us/download/details.aspx?id=56519) | Service tag and region |
| Google Cloud | [cloud.json](https://www.gstatic.com/ipranges/cloud.json) | Region |
| Google | [goog.json](https://www.gstatic.com/ipranges/goog.json) | Google's own services (Search, Gmail, 8.8.8.8), when the address is not a Google Cloud one |
| Oracle | [public_ip_ranges.json](https://docs.oracle.com/en-us/iaas/tools/public_ip_ranges.json) | Tags and region |
| Cloudflare | [IP ranges API](https://api.cloudflare.com/client/v4/ips) | Provider only |
| DigitalOcean, Linode, Vultr | Geofeeds of [DigitalOcean](https://www.digitalocean.com/geo/google.csv), [Linode](https://geoip.linode.com/) and [Vultr](https://geofeed.constant.com/?csv) | City and country |

Names are written the way the lists write them (`EC2`, `CLOUDFRONT`, `AppService`), so you can search the lists for them or use them in firewall rules. Providers that publish no list, such as Alibaba Cloud or Hetzner, are only recognizable by their AS name.

The lists are kept in `$XDG_CACHE_HOME/unt` (or `~/.cache/unt`) on Linux, `~/Library/Caches/unt` on macOS and `%LOCALAPPDATA%\unt\cache` on Windows; set `UNT_CACHE_DIR` to use another folder. If a list cannot be updated, the copy that was downloaded earlier is used. If there is no copy yet, that provider is left out with a warning and the exit code is 1.

### asn

Shows how an AS number is routed on the internet right now: its name, country and registry, the IPv4 and IPv6 prefixes it announces with their RPKI validity, and its neighbors split into upstreams, peers and downstreams. `whois AS15169` tells you who registered the number; `asn` tells you what it does in BGP.

```console
$ unt asn AS15169          # or just 15169
$ unt asn 8.8.8.8          # the AS that announces this address
$ unt asn AS4766 -6        # only the IPv6 prefixes
$ unt asn AS15169 --all    # every prefix and neighbor
```

| Option | Description |
| --- | --- |
| `-W, --timeout <ms>` | Time to wait for each request (default: 20000) |
| `-a, --all` | List every prefix and neighbor |
| `-y, --yes` | Check every listed prefix against RPKI without asking |
| `--visibility` | Also show how many RIS peers see the AS (slow) |
| `-4, --ipv4` / `-6, --ipv6` | Show only IPv4 or IPv6 prefixes |

By default each address family shows its 10 largest prefixes, and each group of neighbors its 5 busiest ones (by the number of AS paths they appear in), with the totals in the headings. `--json` holds the same lists; add `--all` to get everything.

**RPKI.** Each prefix gets its route origin validation state (RFC 6811): `valid` when a ROA of the AS covers it, `invalid` when ROAs cover it but none allows this AS at this length, and `not found` when no ROA covers it. `asn` first downloads the ROAs of the AS in one request and decides most prefixes itself. Prefixes those ROAs do not cover are checked one by one with RIPEstat's validator, but only the ones on screen; the rest are counted as `not checked`. With `--all` every prefix is checked. When that takes more than 500 requests, `asn` asks first (`--yes` skips the question), and where it cannot ask, such as in a pipe or a script, it leaves them unchecked.

**Neighbors.** The neighbors are the ASes seen next to this one in the AS paths collected by RIPE RIS. Whether a neighbor is an upstream (provider), a peer or a downstream (customer) comes from CAIDA AS Rank, which infers these relationships from BGP data once a month. Neighbors it has no relationship for are listed as unclassified.

**Where the data comes from.** `asn` sends the AS number to the [RIPEstat Data API](https://stat.ripe.net/docs/data-api/) for routing and RPKI data and to the [CAIDA AS Rank API](https://api.asrank.caida.org/v2/docs) for relationships and names. As RIPEstat asks, it identifies itself with `sourceapp=uranus-nettools` and sends at most 8 requests at a time. Both services are free and need no API key. RIPEstat's [terms](https://www.ripe.net/about-us/legal/ripestat-service-terms-and-conditions/) allow network analysis, monitoring, debugging and research, but not commercial products built on its data without permission, and CAIDA's [acceptable use agreement](https://www.caida.org/about/legal/aua/public_aua/) asks publications that use its data to cite it. The country, registry and allocation date come from Team Cymru over DNS, like `ip`. Given an IP address, `asn` finds its AS through Team Cymru's DNS and sends only the AS number to RIPEstat and CAIDA. Private and reserved addresses and AS numbers are not sent anywhere. If one of the lookups fails, the rest are still shown with a warning and the exit code is 1.

`--visibility` asks RIPEstat how many RIS peers see the AS. RIPEstat often takes 10 to 40 seconds to work that out, so it is off by default, and this one request waits up to 60 seconds (or `-W`, if that is longer).

### geoip

Shows the approximate location of an IP address: country, region, city, coordinates with an OpenStreetMap link, time zone, network and whether it is a known proxy or VPN. Give it a domain to see every address of that domain in a table.

```console
$ unt geoip 8.8.8.8
$ unt geoip google.com
```

| Option | Description |
| --- | --- |
| `-W, --timeout <ms>` | Time to wait for each lookup (default: 10000) |
| `-4, --ipv4` / `-6, --ipv6` | Use only the IPv4 or IPv6 addresses of a domain |

Locations come from [FreeIPAPI](https://freeipapi.com), with [GeoJS](https://www.geojs.io) as a fallback. Both are free, need no API key and allow commercial use. To look up an address, `geoip` sends it to these services; private and reserved addresses are never sent. Locations are estimates and can differ between services.

### info

Shows everything about a domain or an IP address at once. For a domain it summarizes the registration (registrar, dates, name servers) and lists every address with its host name, AS number, owner, location and cloud. For an IP address it combines the details of `ip` and `geoip`.

```console
$ unt info google.com
$ unt info 8.8.8.8
$ unt info google.com --no-geo   # do not send the addresses to location services
```

| Option | Description |
| --- | --- |
| `-W, --timeout <ms>` | Time to wait for each lookup (default: 10000) |
| `--no-geo` | Skip locations |
| `-4, --ipv4` / `-6, --ipv6` | Use only the IPv4 or IPv6 addresses of a domain |
| `--no-cloud` | Skip cloud detection, so no cloud IP lists are downloaded |
| `--refresh-clouds` | Check the cloud IP lists for updates now instead of once a day |

The cloud comes from the same lists as in [`ip`](#ip).

If one of the lookups fails, the rest are still shown with a warning and the exit code is 1.

### local

Shows this computer's own network setup: the host name and operating system, the default gateway, the configured DNS servers, and every interface with its addresses, MAC address and vendor. It asks nothing of the network, so it works offline and finishes instantly.

```console
$ unt local            # interfaces, gateway and DNS servers
$ unt local --all      # loopback, link-local and empty interfaces too
$ unt local --public   # also look up the public IP address
```

| Option | Description |
| --- | --- |
| `-a, --all` | Show loopback, link-local and interfaces without an address |
| `--public` | Also ask an outside service for the public IP address |
| `-W, --timeout <ms>` | Time to wait for the public IP lookup (default: 5000) |

By default only interfaces that have a real address are listed, and loopback and link-local addresses (`127.0.0.1`, `169.254.x.x`, `fe80::`) are left out, which keeps the list short on machines with several virtual adapters. `--all` shows everything, including interfaces with no address at all.

The vendor is looked up from the MAC address using the bundled [IEEE OUI registry](https://standards.ieee.org/products-programs/regauth/), the same data `sweep` uses. Modern Wi-Fi adapters often use a randomized MAC address for privacy; those have no vendor and are marked `randomized`.

The default gateway is read from the operating system's routing table (`route print` on Windows, `ip route` on Linux, `netstat -rn` on macOS), because Node.js does not report it. Only the numbers are parsed, so a translated routing table works too.

`--public` is the only part that leaves this computer: it asks [GeoJS](https://www.geojs.io) which address the internet sees. Without it, `local` sends nothing anywhere. If that lookup fails the rest is still shown and the exit code is 1.

### conns

Shows which ports this computer is listening on and which connections are open, with the process that owns each socket. Useful for answering "what is using port 3306?" and "what is this machine talking to?".

```console
$ unt conns                   # listening ports and open connections
$ unt conns --listen          # only the ports being listened on
$ unt conns -p 3306 --names   # who is using port 3306
$ unt conns --established --resolve
$ unt conns --udp
```

| Option | Description |
| --- | --- |
| `-l, --listen` | Show only the listening sockets |
| `-e, --established` | Show only the sockets with a live connection |
| `-p, --port <port>` | Show only sockets using this port, at either end |
| `--tcp` / `--udp` | Show only TCP or only UDP sockets |
| `--names` | Look up the name of the program owning each socket |
| `--resolve` | Look up the host names of the remote addresses |
| `-W, --timeout <ms>` | Time to wait for each system command (default: 10000) |

The socket list comes from the operating system (`netstat -ano` on Windows, `ss` or `netstat` on Linux, `netstat` plus `lsof` on macOS), because Node.js cannot list sockets. Only the addresses and numbers are read, so a translated output works too.

The process number is always shown. `--names` turns it into a program name as well, which costs one extra command (`tasklist` on Windows, `ps` elsewhere). Without administrator rights, sockets owned by other users may show no process at all; the address and state are still listed. Sockets with no owning process (Windows reports process 0 for those) are shown with an empty column.

`--established` means a live connection only, so sockets that are being cleaned up (`TIME_WAIT`, `CLOSE_WAIT`) are left out; they still appear in the default listing.

`--resolve` looks up the host name of each distinct remote address through reverse DNS, at most 16 at a time. Where the system DNS servers cannot be reached, it falls back to DNS-over-HTTPS the same way `ip` does. Many server addresses have no reverse record, so a missing name is normal.

### traffic

Shows how fast each network interface is receiving (RX) and sending (TX) right now, updated every second the way `nload` and `bmon` do. Useful for answering "is something using the bandwidth right now?".

```console
$ unt traffic                 # live, until Ctrl+C
$ unt traffic eth0            # one interface: an exact name, or part of one
$ unt traffic wsl -c 10       # measure 10 samples, then stop
$ unt traffic --bytes         # MB/s instead of Mbps
$ unt traffic --packets       # packets per second
$ unt traffic --errors        # errors and drops as well
$ unt traffic --json          # 5 samples, then JSON for scripts
```

| Option | Description |
| --- | --- |
| `-i, --interval <seconds>` | Seconds between samples (default: 1) |
| `-c, --count <n>` | Samples to take, then stop (default: until Ctrl+C on a terminal, 5 otherwise) |
| `-a, --all` | Show loopback and interfaces without an address |
| `--bytes` | Show bytes per second (kB/s, MB/s) instead of bits per second |
| `--packets` | Show packets per second instead of bits per second |
| `--errors` | Add columns with the errors and drops counted while measuring |

On a terminal the table is redrawn in place every interval. Each interface has two rows, RX and TX, with the rate of the last interval (NOW), the average and maximum since the start, and a sparkline of recent rates. Press `Ctrl+C` to stop: the live table is then replaced by a final one that shows the total received and sent (TOTAL) instead of NOW. When the output goes to a pipe or a file, or with `--json`, `traffic` takes 5 samples (or `-c`) and prints the final table once.

Rates use SI units (1 kbps = 1000 bit/s). The tallest sparkline bar always stands for at least 100 kbps, so the background chatter of an idle interface stays at the bottom instead of filling the bar.

By default only interfaces that have a real address are shown, the same rule `local` uses; `--all` adds loopback and every other interface. Names given as arguments are matched regardless of case: an exact name picks that interface only, otherwise every interface whose name contains the text is shown, so `unt traffic wsl` finds `vEthernet (WSL (Hyper-V firewall))`. A named interface is shown even without an address. An interface that appears while measuring (a VPN connecting, say) joins the table at the next update; one that disappears keeps its row, with `-` as its current rate.

`--errors` counts the packets that arrived broken (ERRORS) and the packets the system threw away (DROPS) since the start. Drops often rise for harmless reasons, such as packets of a protocol nothing on this computer uses, so take them as a hint. Broken packets usually mean a bad cable, interference or a driver problem, so `traffic` warns about them even without `--errors`. macOS does not report receive drops, so that cell shows `-` there.

The counters come from the operating system, because Node.js does not report them: `/proc/net/dev` on Linux, `netstat -ibnd` on macOS, and the .NET network interface statistics on Windows, read by one PowerShell process that stays open while measuring (PowerShell takes about a third of a second to start, so it is not started for every sample). No administrator rights are needed and nothing is sent anywhere. Which program is using the bandwidth is out of scope, because per-process numbers need administrator rights on Linux and Windows; `unt conns --names` shows which programs have connections open.

JSON always gives rates in bits and packets per second, whatever the display options, with totals in bytes and packets and the value of every sample. Values the system does not report are `null`.

The exit code is 0 when the measurement finishes or is stopped with Ctrl+C, and 1 when no interface matches a given name or the counters cannot be read.

### version

Shows the installed version, the platform, and how `unt` was installed. With `--check`, it also asks GitHub whether a newer release is out and, if so, prints the command that updates `unt` the way it was installed, with a link to the release notes.

```console
$ unt version                   # version, platform and install method
$ unt version --check           # also look for a newer release on GitHub
$ unt version --check --json    # updateAvailable and the update command, for scripts
```

| Option | Description |
| --- | --- |
| `--check` | Ask GitHub for the latest release and show how to update |

Without `--check`, `version` sends nothing anywhere, and `unt` never checks for updates on its own. `--check` sends one request to the GitHub API (`api.github.com`) and waits up to 10 seconds for the answer. GitHub accepts 60 such requests an hour from one IP address without signing in; when that limit is reached, `unt` says when to try again. Only stable releases are offered, because those are what every install method below delivers.

The check exits with 1 only when it cannot reach GitHub or gets an unexpected answer. An available update still exits with 0, so scripts should read `updateAvailable` from `--json`.

The install method is worked out from where the executable is, without running any package manager:

| Installed with | Recognized by | Update command shown |
| --- | --- | --- |
| apt | `/usr/bin/unt`, registered with dpkg, repository enabled | `sudo apt update && sudo apt install --only-upgrade unt` |
| `.deb` file | `/usr/bin/unt`, registered with dpkg, no repository | Download the new `.deb`, then `sudo apt install ./unt_<version>_<arch>.deb` |
| Homebrew | `…/Cellar/unt/<version>/bin/unt` | `brew upgrade unt` |
| winget | `…\WinGet\Packages\…` or `…\WinGet\Links\…` | `winget upgrade JAEJUN090210.UranusNetTools` |
| Install script | `~/.local/bin/unt`, `/usr/local/bin/unt`, or `%LOCALAPPDATA%\Programs\unt\unt.exe` | The same install script command (with `sudo` for `/usr/local/bin`) |
| Anything else | | The archive for your platform, and which file to replace |

A package held with `apt-mark hold`, or a pinned `unt@<version>` formula, is marked as such, and the update command releases the hold or swaps the formula first. winget offers a new version only after Microsoft reviews it, which can take a few days after a release.

## Installation

`unt` ships as a single executable with Node.js built in, so nothing else needs to be installed. It runs on Windows 10 or later (x64), macOS 13.5 or later (Apple silicon and Intel), and Linux with glibc 2.28 or later (x64 and arm64).

| Platform | Ways to install |
| --- | --- |
| Linux, macOS | [Install script](#install-script) |
| Windows | [Install script](#install-script), winget (coming soon) |
| Ubuntu, Debian | [apt](#apt-ubuntu-debian) |
| macOS | [Homebrew](#homebrew-macos) |
| Any | [Direct download](#direct-download) |

To see whether a newer version is out and how to update the copy you have, run `unt version --check`.

### Install script

On Linux and macOS:

```console
$ curl -fsSL https://jaejun090210.github.io/Uranus-NetTools/install.sh | sh
```

On Windows, in PowerShell:

```console
> irm https://jaejun090210.github.io/Uranus-NetTools/install.ps1 | iex
```

The script picks the build for your operating system and CPU from the latest release, checks it against `SHA256SUMS`, and installs it without administrator rights:

- **Linux and macOS**: `~/.local/bin/unt` (`/usr/local/bin/unt` when run as root). If the folder is not on your `PATH`, one line is added to your shell's startup file (`~/.zshrc`, `~/.bashrc`, `~/.bash_profile` on macOS, fish's `conf.d`, or `~/.profile`), so open a new terminal afterwards.
- **Windows**: `%LOCALAPPDATA%\Programs\unt\unt.exe`, added to your user `PATH`. It works right away in the same window.

Run the script again to update, and delete the executable to uninstall. These environment variables change what it does:

| Variable | Effect |
| --- | --- |
| `UNT_VERSION` | Install this version instead of the latest, such as `1.0.1` |
| `UNT_INSTALL_DIR` | Install into this folder |
| `UNT_NO_MODIFY_PATH` | Set to `1` to leave `PATH` and startup files alone |

```console
$ curl -fsSL https://jaejun090210.github.io/Uranus-NetTools/install.sh | UNT_VERSION=1.0.1 sh
> $env:UNT_VERSION = '1.0.1'; irm https://jaejun090210.github.io/Uranus-NetTools/install.ps1 | iex
```

### apt (Ubuntu, Debian)

Add the repository and its signing key once, then install:

```console
$ sudo install -d -m 0755 /etc/apt/keyrings
$ curl -fsSL https://jaejun090210.github.io/Uranus-NetTools/apt/uranus-nettools.gpg | sudo tee /etc/apt/keyrings/uranus-nettools.gpg > /dev/null
$ echo "deb [signed-by=/etc/apt/keyrings/uranus-nettools.gpg] https://jaejun090210.github.io/Uranus-NetTools/apt stable main" | sudo tee /etc/apt/sources.list.d/uranus-nettools.list
$ sudo apt update
$ sudo apt install unt
```

New versions arrive with `sudo apt upgrade`. The packages are built for amd64 and arm64 and install on Ubuntu 20.04, Debian 11, and newer.

The repository keeps the 10 most recent versions, which `apt list -a unt` shows. To install one of them, add its version. Holding the package keeps `sudo apt upgrade` from replacing it until you run `sudo apt-mark unhold unt`:

```console
$ sudo apt install unt=1.0.1
$ sudo apt-mark hold unt
```

### Homebrew (macOS)

```console
$ brew install jaejun090210/tap/unt
```

New versions arrive with `brew upgrade`.

Every release is also published as a formula pinned to its version, `unt@<version>`, which `brew upgrade` leaves alone. It installs the same `unt` command, so uninstall any other version first:

```console
$ brew uninstall unt
$ brew install jaejun090210/tap/unt@1.0.1
```

### Direct download

Every [release](https://github.com/JAEJUN090210/Uranus-NetTools/releases/latest) has these files:

| Platform | File |
| --- | --- |
| Windows x64 | `unt-<version>-windows-x64.zip` |
| macOS Apple silicon | `unt-<version>-macos-arm64.tar.gz` |
| macOS Intel | `unt-<version>-macos-x64.tar.gz` |
| Linux x64 | `unt-<version>-linux-x64.tar.gz`, `unt_<version>_amd64.deb` |
| Linux arm64 | `unt-<version>-linux-arm64.tar.gz`, `unt_<version>_arm64.deb` |

Each archive holds the `unt` executable (`unt.exe` on Windows), the license, and the licenses of the bundled Node.js and libraries. Extract it and move the executable to a folder on your `PATH`. `SHA256SUMS` lists the checksum of every file.

The executables are not code-signed, so the first run may be blocked:

- **Windows**: if SmartScreen shows "Windows protected your PC", choose **More info**, then **Run anyway**. You can also clear the download mark once in PowerShell with `Unblock-File .\unt.exe`. The install script is not affected.
- **macOS**: Gatekeeper refuses to open a file downloaded with a browser because it is not notarized. Clear the download mark once with `xattr -d com.apple.quarantine unt`. Homebrew, the install script, and files downloaded with `curl` are not affected.

## Building from source

Node.js 22.13 or later is required.

```console
$ git clone https://github.com/JAEJUN090210/Uranus-NetTools.git
$ cd Uranus-NetTools
$ npm install
$ npm run build
$ node dist/unt.cjs --help
```

Run `npm link` after building to use the `unt` command from anywhere. For a standalone executable for the platform you are on, run `npm run build:sea` after `npm run build`; it is written to `dist/sea`.

## Responsible use

Scanning and probing tools can disrupt networks and may violate laws or policies when used against systems you do not control. Only scan hosts and networks you own or have explicit permission to test.

## Contributing

Contributions are welcome. Before opening an issue or a pull request, please read the following guides (written in Korean):

- [CONTRIBUTING.md](CONTRIBUTING.md): workflow, issues and labels, branches, pull requests, versioning
- [COMMIT_CONVENTION.md](COMMIT_CONVENTION.md): commit message format

## License

Copyright (C) 2026 JAEJUN JEON

Uranus-NetTools is free software, licensed under the [GNU General Public License v3.0](LICENSE).
