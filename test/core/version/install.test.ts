import { posix } from 'node:path';

import { describe, expect, it } from 'vitest';

import { detectInstallation, type InstallProbe } from '../../../src/core/version/install';

interface FakeSystem {
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly isSea?: boolean;
  readonly executable: string;
  /** 심볼릭 링크와 그 대상입니다. */
  readonly links?: Readonly<Record<string, string>>;
  /** 있는 파일과 그 내용입니다. */
  readonly files?: Readonly<Record<string, string>>;
}

function missing(path: string): Promise<never> {
  return Promise.reject(Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' }));
}

/** 정해 준 파일과 링크만 있는 가짜 파일 시스템으로 설치 방식을 알아봅니다. */
function detect(system: FakeSystem) {
  const files = system.files ?? {};
  const probe: InstallProbe = {
    platform: system.platform ?? 'linux',
    env: system.env ?? { HOME: '/home/alice' },
    isSea: system.isSea ?? true,
    executable: system.executable,
    realpath: (path) => Promise.resolve(system.links?.[path] ?? path),
    readFile: (path) => {
      const text = files[path];
      return text === undefined ? missing(path) : Promise.resolve(text);
    },
    readdir: (folder) => {
      const names = Object.keys(files)
        .filter((file) => posix.dirname(file) === folder)
        .map((file) => posix.basename(file));
      return names.length === 0 ? missing(folder) : Promise.resolve(names);
    },
  };
  return detectInstallation(probe);
}

/** /var/lib/dpkg/status의 모양입니다. 패키지마다 빈 줄로 나뉩니다. */
function dpkgStatus(selection = 'install'): string {
  return [
    'Package: tzdata\nStatus: install ok installed\nVersion: 2024a-0ubuntu0.22.04\n',
    `Package: unt\nStatus: ${selection} ok installed\nPriority: optional\nSection: net\nArchitecture: amd64\nVersion: 1.1.2\n`,
    'Package: zlib1g\nStatus: install ok installed\nVersion: 1:1.2.11.dfsg-2ubuntu9.2\n',
  ].join('\n');
}

const APT_LINE =
  'deb [signed-by=/etc/apt/keyrings/uranus-nettools.gpg] https://jaejun090210.github.io/Uranus-NetTools/apt stable main';
const UBUNTU_SOURCES = `Types: deb
URIs: http://archive.ubuntu.com/ubuntu/
Suites: noble noble-updates
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
`;

/** .deb로 설치한 unt와, 주어진 apt 설정 파일들입니다. */
function debian(sources: Readonly<Record<string, string>>, selection = 'install'): FakeSystem {
  return {
    executable: '/usr/bin/unt',
    files: {
      '/var/lib/dpkg/status': dpkgStatus(selection),
      '/etc/apt/sources.list.d/ubuntu.sources': UBUNTU_SOURCES,
      ...sources,
    },
  };
}

describe('detectInstallation', () => {
  it('reports a source build when node runs the script', async () => {
    expect(
      await detect({ isSea: false, executable: '/home/alice/Uranus-NetTools/dist/unt.cjs' }),
    ).toEqual({
      method: 'source',
      path: '/home/alice/Uranus-NetTools/dist/unt.cjs',
      pinned: false,
    });
  });

  it('follows the Homebrew link into the Cellar', async () => {
    expect(
      await detect({
        platform: 'darwin',
        env: { HOME: '/Users/alice' },
        executable: '/opt/homebrew/bin/unt',
        links: { '/opt/homebrew/bin/unt': '/opt/homebrew/Cellar/unt/1.1.2/bin/unt' },
      }),
    ).toEqual({
      method: 'homebrew',
      path: '/opt/homebrew/Cellar/unt/1.1.2/bin/unt',
      pinned: false,
      formula: 'unt',
    });
  });

  it('recognizes Homebrew on Linux', async () => {
    const installation = await detect({
      executable: '/home/linuxbrew/.linuxbrew/Cellar/unt/1.1.2/bin/unt',
    });

    expect(installation.method).toBe('homebrew');
  });

  it('marks a formula pinned to a version', async () => {
    expect(await detect({ executable: '/usr/local/Cellar/unt@1.0.1/1.0.1/bin/unt' })).toEqual({
      method: 'homebrew',
      path: '/usr/local/Cellar/unt@1.0.1/1.0.1/bin/unt',
      pinned: true,
      formula: 'unt@1.0.1',
    });
  });

  it('reports apt when dpkg knows unt and the repository is set up', async () => {
    expect(
      await detect(debian({ '/etc/apt/sources.list.d/uranus-nettools.list': `${APT_LINE}\n` })),
    ).toEqual({ method: 'apt', path: '/usr/bin/unt', pinned: false });
  });

  it('reads the repository from a deb822 .sources file too', async () => {
    const sources = `Types: deb
URIs: https://jaejun090210.github.io/Uranus-NetTools/apt
Suites: stable
Components: main
Signed-By: /etc/apt/keyrings/uranus-nettools.gpg
`;
    const installation = await detect(
      debian({ '/etc/apt/sources.list.d/uranus-nettools.sources': sources }),
    );

    expect(installation.method).toBe('apt');
  });

  it('marks a package held with apt-mark hold', async () => {
    const installation = await detect(debian({ '/etc/apt/sources.list': `${APT_LINE}\n` }, 'hold'));

    expect(installation).toEqual({ method: 'apt', path: '/usr/bin/unt', pinned: true });
  });

  it('reports a .deb file when the apt repository is not set up', async () => {
    expect(await detect(debian({}))).toEqual({
      method: 'deb',
      path: '/usr/bin/unt',
      pinned: false,
    });
  });

  it('ignores a repository line that a release upgrade commented out', async () => {
    const list = `# ${APT_LINE} # disabled on upgrade to noble\n`;
    const installation = await detect(
      debian({ '/etc/apt/sources.list.d/uranus-nettools.list': list }),
    );

    expect(installation.method).toBe('deb');
  });

  it('ignores a deb822 entry with Enabled: no', async () => {
    const sources = `Types: deb
URIs: https://jaejun090210.github.io/Uranus-NetTools/apt
Suites: stable
Components: main
Enabled: no
`;
    const installation = await detect(
      debian({ '/etc/apt/sources.list.d/uranus-nettools.sources': sources }),
    );

    expect(installation.method).toBe('deb');
  });

  it('does not take a file copied into /usr/bin for a package', async () => {
    expect(await detect({ executable: '/usr/bin/unt' })).toEqual({
      method: 'unknown',
      path: '/usr/bin/unt',
      pinned: false,
    });
  });

  it('does not count a removed package that left its settings behind', async () => {
    const installation = await detect({
      executable: '/usr/bin/unt',
      files: {
        '/var/lib/dpkg/status': dpkgStatus().replace(
          'install ok installed\nPriority',
          'deinstall ok config-files\nPriority',
        ),
      },
    });

    expect(installation.method).toBe('unknown');
  });

  it.each(['/home/alice/.local/bin/unt', '/usr/local/bin/unt'])(
    'reports the install script for %s',
    async (executable) => {
      expect(await detect({ executable })).toEqual({
        method: 'script',
        path: executable,
        pinned: false,
      });
    },
  );

  it('compares the Windows install script folder without case', async () => {
    const installation = await detect({
      platform: 'win32',
      env: { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' },
      executable: 'c:\\users\\alice\\appdata\\local\\Programs\\unt\\unt.exe',
    });

    expect(installation.method).toBe('script');
  });

  it.each([
    'C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WinGet\\Packages\\JAEJUN090210.UranusNetTools_Microsoft.Winget.Source_8wekyb3d8bbwe\\unt.exe',
    'C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WinGet\\Links\\unt.exe',
    'C:\\Program Files\\WinGet\\Packages\\JAEJUN090210.UranusNetTools_Microsoft.Winget.Source_8wekyb3d8bbwe\\unt.exe',
  ])('reports winget for %s', async (executable) => {
    const installation = await detect({
      platform: 'win32',
      env: { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' },
      executable,
    });

    expect(installation.method).toBe('winget');
  });

  it.each([
    { platform: 'linux' as const, executable: '/opt/tools/unt' },
    { platform: 'darwin' as const, executable: '/Users/alice/Downloads/unt' },
    { platform: 'win32' as const, executable: 'D:\\tools\\unt.exe' },
  ])('reports an unknown method for $executable', async ({ platform, executable }) => {
    const installation = await detect({
      platform,
      env: { HOME: '/home/alice', LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' },
      executable,
    });

    expect(installation).toEqual({ method: 'unknown', path: executable, pinned: false });
  });
});
