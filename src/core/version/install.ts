import { posix, win32 } from 'node:path';

/**
 * unt를 설치한 방법입니다. 업데이트 명령이 이에 따라 달라집니다.
 * - deb: apt 저장소 없이 .deb 파일로 설치했습니다.
 * - script: install.sh나 install.ps1이 기본 위치에 설치했습니다.
 * - unknown: 압축 파일을 직접 풀었거나, 설치 스크립트로 다른 폴더에 설치해서 알 수 없습니다.
 * - source: 단일 실행 파일이 아니라 node로 dist/unt.cjs나 소스를 실행했습니다.
 */
export type InstallMethod = 'apt' | 'deb' | 'homebrew' | 'winget' | 'script' | 'unknown' | 'source';

export interface Installation {
  readonly method: InstallMethod;
  /** 실행 파일의 실제 경로(심볼릭 링크를 따라간 경로)입니다. 소스 빌드면 node가 실행한 스크립트입니다. */
  readonly path: string;
  /** 버전을 고정해서 업그레이드 명령으로는 올라가지 않습니다. (Homebrew unt@<버전>, apt-mark hold) */
  readonly pinned: boolean;
  /** Homebrew formula 이름입니다. (unt, 버전을 고정했으면 unt@1.0.1) */
  readonly formula?: string;
}

/** 설치 방식을 알아내는 데 필요한 것들입니다. 테스트에서 가짜 파일 시스템을 넣을 수 있게 모았습니다. */
export interface InstallProbe {
  readonly platform: NodeJS.Platform;
  readonly env: NodeJS.ProcessEnv;
  /** 단일 실행 파일(SEA)로 실행 중인지입니다. */
  readonly isSea: boolean;
  /** 단일 실행 파일이면 process.execPath, 아니면 node가 실행한 스크립트(process.argv[1])입니다. */
  readonly executable: string;
  readonly realpath: (path: string) => Promise<string>;
  readonly readFile: (path: string) => Promise<string>;
  readonly readdir: (path: string) => Promise<string[]>;
}

/** .deb 패키지가 실행 파일을 두는 곳입니다. */
const DEB_PATH = '/usr/bin/unt';
/** 설치 스크립트를 root로 실행했을 때 설치하는 곳입니다. */
export const SCRIPT_ROOT_PATH = '/usr/local/bin/unt';
/** dpkg가 설치된 패키지와 그 선택 상태(install, hold 등)를 적어 두는 파일입니다. */
const DPKG_STATUS = '/var/lib/dpkg/status';
/** README대로 등록한 apt 저장소 주소입니다. 대소문자를 가리지 않고 찾습니다. */
const APT_REPOSITORY = 'jaejun090210.github.io/uranus-nettools/apt';

/**
 * 실행 파일이 놓인 곳을 보고 설치 방식을 알아냅니다. 파일만 읽고 패키지 관리자 명령은 실행하지 않습니다.
 * Homebrew는 Cellar 폴더, winget은 WinGet 폴더, apt는 /usr/bin과 dpkg 기록, 설치 스크립트는 기본 위치로 알아봅니다.
 */
export async function detectInstallation(probe: InstallProbe): Promise<Installation> {
  const path = await probe.realpath(probe.executable).catch(() => probe.executable);
  if (!probe.isSea) {
    return { method: 'source', path, pinned: false };
  }
  if (probe.platform === 'win32') {
    if (/\\winget\\(?:packages|links)\\/i.test(path)) {
      return { method: 'winget', path, pinned: false };
    }
  } else {
    // Homebrew는 <접두사>/Cellar/<formula>/<버전>/bin/unt에 설치하고 bin/unt를 링크로 둡니다.
    const formula = /\/Cellar\/(unt(?:@[^/]+)?)\/[^/]+\/bin\/unt$/.exec(path)?.[1];
    if (formula !== undefined) {
      return { method: 'homebrew', path, pinned: formula !== 'unt', formula };
    }
    if (path === DEB_PATH) {
      const selection = await dpkgSelection(probe);
      if (selection !== undefined) {
        const method = (await hasAptRepository(probe)) ? 'apt' : 'deb';
        return { method, path, pinned: selection === 'hold' };
      }
    }
  }
  if (await isScriptLocation(path, probe)) {
    return { method: 'script', path, pinned: false };
  }
  return { method: 'unknown', path, pinned: false };
}

/**
 * dpkg에 설치된 unt의 선택 상태입니다. 보통은 install이고, apt-mark hold로 고정했으면 hold입니다.
 * dpkg에 unt가 설치돼 있지 않으면 undefined입니다.
 */
async function dpkgSelection(probe: InstallProbe): Promise<string | undefined> {
  const text = await probe.readFile(DPKG_STATUS).catch(() => '');
  const stanza = text.split(/\n\n+/).find((entry) => /^Package: unt$/m.test(entry));
  // Status: <선택> <플래그> <상태>, 예: "Status: hold ok installed"
  const status = stanza === undefined ? undefined : /^Status: (\S+) \S+ (\S+)$/m.exec(stanza);
  return status?.[2] === 'installed' ? status[1] : undefined;
}

/**
 * apt 설정에 우리 저장소가 켜져 있는지 봅니다. 한 줄 형식(.list)과 deb822 형식(.sources)을 모두 읽고,
 * 주석으로 막은 줄과 "Enabled: no"인 항목은 뺍니다. 배포판을 올릴 때 바깥 저장소가 이렇게 꺼집니다.
 */
async function hasAptRepository(probe: InstallProbe): Promise<boolean> {
  const folder = '/etc/apt/sources.list.d';
  const names = await probe.readdir(folder).catch(() => []);
  const files = [
    '/etc/apt/sources.list',
    ...names
      .filter((name) => name.endsWith('.list') || name.endsWith('.sources'))
      .map((name) => `${folder}/${name}`),
  ];
  for (const file of files) {
    if (enablesRepository(await probe.readFile(file).catch(() => ''))) {
      return true;
    }
  }
  return false;
}

function enablesRepository(text: string): boolean {
  return text.split(/\n\s*\n/).some((paragraph) => {
    const lines = paragraph
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'));
    return (
      lines.some((line) => line.toLowerCase().includes(APT_REPOSITORY)) &&
      !lines.some((line) => /^enabled:\s*no$/i.test(line))
    );
  });
}

/** 설치 스크립트의 기본 위치인지 봅니다. UNT_INSTALL_DIR로 바꾼 폴더는 알 수 없습니다. */
async function isScriptLocation(path: string, probe: InstallProbe): Promise<boolean> {
  const { HOME: home, LOCALAPPDATA: localAppData } = probe.env;
  const candidates =
    probe.platform === 'win32'
      ? [localAppData === undefined ? '' : win32.join(localAppData, 'Programs', 'unt', 'unt.exe')]
      : [home === undefined ? '' : posix.join(home, '.local', 'bin', 'unt'), SCRIPT_ROOT_PATH];
  for (const candidate of candidates) {
    if (candidate !== '' && (await isSamePath(path, candidate, probe))) {
      return true;
    }
  }
  return false;
}

/** 후보 경로도 실제 경로로 바꿔서 비교합니다. Windows는 대소문자를 가리지 않습니다. */
async function isSamePath(path: string, candidate: string, probe: InstallProbe): Promise<boolean> {
  const resolved = await probe.realpath(candidate).catch(() => candidate);
  return probe.platform === 'win32'
    ? resolved.toLowerCase() === path.toLowerCase()
    : resolved === path;
}
