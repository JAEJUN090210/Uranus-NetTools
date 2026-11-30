import { type Installation, SCRIPT_ROOT_PATH } from './install';
import type { LatestRelease } from './release';

const DOWNLOAD_URL = 'https://github.com/JAEJUN090210/Uranus-NetTools/releases/download';
const PAGES_URL = 'https://jaejun090210.github.io/Uranus-NetTools';
const WINGET_ID = 'JAEJUN090210.UranusNetTools';
const HOMEBREW_FORMULA = 'jaejun090210/tap/unt';
/** apt upgrade는 다른 패키지까지 올리므로 unt만 올립니다. 저장소 목록을 먼저 새로 받아야 새 버전이 보입니다. */
const APT_UPGRADE = 'sudo apt update && sudo apt install --only-upgrade unt';
const APT_UNHOLD = 'sudo apt-mark unhold unt';
/** .deb 파일 이름에 쓰는 Debian 아키텍처 이름입니다. */
const DEB_ARCHITECTURES: Readonly<Record<string, string>> = { x64: 'amd64', arm64: 'arm64' };

export interface UpdateGuide {
  /** 실행할 명령입니다. download가 있으면 내려받은 다음에 실행합니다. */
  readonly command?: string;
  /** 내려받을 파일 주소입니다. 이 플랫폼용 파일이 릴리스에 없으면 릴리스 페이지입니다. */
  readonly download?: string;
  /** 사람이 따라 할 순서입니다. 명령 하나면 그 명령, 내려받아야 하면 여러 줄입니다. */
  readonly steps: readonly string[];
  /** 업그레이드 명령으로는 올라가지 않는 사정입니다. (버전 고정) */
  readonly note?: string;
}

export interface SystemTarget {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
}

/** 릴리스 파일 이름에 쓰는 운영체제·CPU 이름입니다. (예: windows-x64, macos-arm64) */
export function releaseTarget({ platform, arch }: SystemTarget): string {
  const os = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : platform;
  return `${os}-${arch}`;
}

const HELD_NOTE = 'This install is held by apt-mark hold. To move to the latest version:';

/** 설치 방식에 맞춰 latest로 올리는 방법을 만듭니다. */
export function updateGuide(
  installation: Installation,
  latest: LatestRelease,
  system: SystemTarget,
): UpdateGuide {
  const run = (command: string, note?: string): UpdateGuide => ({
    command,
    steps: [command],
    ...(note === undefined ? {} : { note }),
  });
  switch (installation.method) {
    case 'apt':
      return installation.pinned
        ? run(`${APT_UNHOLD} && ${APT_UPGRADE}`, HELD_NOTE)
        : run(APT_UPGRADE);
    case 'deb':
      return debGuide(installation, latest, system);
    case 'homebrew': {
      const { formula = 'unt' } = installation;
      if (formula === 'unt') {
        return run('brew upgrade unt');
      }
      return run(
        `brew uninstall ${formula} && brew install ${HOMEBREW_FORMULA}`,
        `This install is pinned to ${formula.slice('unt@'.length)}. To move to the latest version:`,
      );
    }
    case 'winget':
      return run(`winget upgrade ${WINGET_ID}`);
    case 'script':
      if (system.platform === 'win32') {
        return run(`irm ${PAGES_URL}/install.ps1 | iex`);
      }
      // root로 /usr/local/bin에 설치했으면 다시 root로 실행해야 같은 곳을 덮어씁니다.
      return run(
        `curl -fsSL ${PAGES_URL}/install.sh | ${installation.path === SCRIPT_ROOT_PATH ? 'sudo sh' : 'sh'}`,
      );
    case 'source':
      return run('git pull && npm install && npm run build');
    case 'unknown':
      return downloadGuide(installation, latest, system);
  }
}

/** 릴리스에 그 파일이 있으면 내려받을 주소입니다. 없으면 undefined입니다. */
function assetUrl(latest: LatestRelease, name: string): string | undefined {
  return latest.assets.includes(name) ? `${DOWNLOAD_URL}/v${latest.version}/${name}` : undefined;
}

function debGuide(
  installation: Installation,
  latest: LatestRelease,
  system: SystemTarget,
): UpdateGuide {
  const architecture = DEB_ARCHITECTURES[system.arch];
  const name = architecture === undefined ? '' : `unt_${latest.version}_${architecture}.deb`;
  const download = assetUrl(latest, name);
  if (download === undefined) {
    return downloadGuide(installation, latest, system);
  }
  const install = `sudo apt install ./${name}`;
  const command = installation.pinned ? `${APT_UNHOLD} && ${install}` : install;
  return {
    command,
    download,
    steps: [`download ${download}`, `and run ${command}`],
    ...(installation.pinned ? { note: HELD_NOTE } : {}),
  };
}

/** 이 플랫폼용 압축 파일을 받아 지금 실행 파일을 바꾸라고 안내합니다. */
function downloadGuide(
  installation: Installation,
  latest: LatestRelease,
  system: SystemTarget,
): UpdateGuide {
  const windows = system.platform === 'win32';
  const target = releaseTarget(system);
  const download = assetUrl(
    latest,
    `unt-${latest.version}-${target}${windows ? '.zip' : '.tar.gz'}`,
  );
  const executable = windows ? 'unt.exe' : 'unt';
  const replace = `and replace ${installation.path} with the ${executable} inside`;
  if (download === undefined) {
    return {
      download: latest.url,
      steps: [`download the build for ${target} from ${latest.url}`, replace],
    };
  }
  return { download, steps: [`download ${download}`, replace] };
}
