import { readdir, readFile, realpath } from 'node:fs/promises';
import { isSea } from 'node:sea';

import { Command } from 'commander';

import pkg from '../../package.json' with { type: 'json' };
import type { Runtime } from '../cli/runtime';
import { detectInstallation, type Installation } from '../core/version/install';
import {
  compareVersions,
  fetchLatestRelease,
  type LatestRelease,
  type ReleaseOptions,
} from '../core/version/release';
import { releaseTarget, type UpdateGuide, updateGuide } from '../core/version/update';
import type { Field } from '../ui/fields';
import { Output } from '../ui/output';
import { formatDate } from './lookup-format';

/** GitHub의 답을 기다리는 시간입니다. 옵션으로 바꾸지 않습니다. */
const TIMEOUT_MS = 10_000;

interface VersionOptions {
  readonly check?: boolean;
}

/** 테스트에서 버전, 설치 방식, GitHub 응답을 정해 넣을 수 있도록 모았습니다. */
export interface VersionServices {
  readonly version: string;
  /** 실행 중인 CPU입니다. (process.arch) */
  readonly arch: string;
  /** 실행 중인 Node.js의 버전입니다. 단일 실행 파일이면 그 안에 든 Node.js입니다. */
  readonly nodeVersion: string;
  readonly detectInstallation: () => Promise<Installation>;
  readonly fetchLatestRelease: (options: ReleaseOptions) => Promise<LatestRelease>;
}

function systemServices(runtime: Runtime): VersionServices {
  const sea = isSea();
  return {
    version: pkg.version,
    arch: process.arch,
    nodeVersion: process.version,
    detectInstallation: () =>
      detectInstallation({
        platform: runtime.platform,
        env: runtime.env,
        isSea: sea,
        executable: sea ? process.execPath : (process.argv[1] ?? process.execPath),
        realpath: (path) => realpath(path),
        readFile: (path) => readFile(path, 'utf8'),
        readdir: (path) => readdir(path),
      }),
    fetchLatestRelease,
  };
}

export function createVersionCommand(
  runtime: Runtime,
  services: VersionServices = systemServices(runtime),
): Command {
  return new Command('version')
    .description('show the version and how unt was installed')
    .option('--check', 'look for a newer release on GitHub')
    .action(async (options: VersionOptions, command: Command) => {
      const output = new Output(runtime, command.optsWithGlobals());
      const installation = await services.detectInstallation();
      const system = { platform: runtime.platform, arch: services.arch };
      const report = {
        version: services.version,
        platform: releaseTarget(system),
        node: services.nodeVersion,
        install: {
          method: installation.method,
          path: installation.path,
          pinned: installation.pinned,
        },
      };
      const fields = (latest?: LatestRelease): Field[] => [
        ['Version', services.version],
        ['Latest', latest === undefined ? undefined : describeRelease(latest)],
        ['Platform', `${report.platform} (Node.js ${services.nodeVersion})`],
        ['Installed', `${describeInstallation(installation)} (${installation.path})`],
      ];

      if (options.check !== true) {
        output.result(report, () => {
          output.fields(fields());
        });
        return;
      }

      // --check를 줄 때만 밖으로 요청을 보냅니다.
      const latest = await services.fetchLatestRelease({
        signal: runtime.signal,
        timeoutMs: TIMEOUT_MS,
        onRequest: (url) => {
          output.debug(`querying ${url}`);
        },
      });
      const order = compareVersions(latest.version, services.version);
      const guide = order > 0 ? updateGuide(installation, latest, system) : undefined;
      const data = {
        ...report,
        latest: {
          version: latest.version,
          publishedAt: latest.publishedAt ?? null,
          url: latest.url,
        },
        updateAvailable: guide !== undefined,
        ...(guide === undefined ? {} : { update: updateJson(guide) }),
      };
      output.result(data, () => {
        output.fields(fields(latest));
        output.line();
        if (guide !== undefined) {
          printGuide(output, guide, latest);
          if (installation.method === 'winget') {
            output.hint(
              'winget gets new versions after Microsoft reviews them, which can take a few days.',
            );
          }
        } else if (order === 0) {
          output.success(`unt ${services.version} is the latest version.`);
        } else {
          output.success(
            `unt ${services.version} is newer than the latest release (${latest.version}).`,
          );
        }
      });
    });
}

function describeRelease(release: LatestRelease): string {
  const date = formatDate(release.publishedAt);
  return date === undefined ? release.version : `${release.version} (released ${date})`;
}

function describeInstallation(installation: Installation): string {
  const held = installation.pinned ? ', held' : '';
  switch (installation.method) {
    case 'apt':
      return `apt${held}`;
    case 'deb':
      return `deb package${held}`;
    case 'homebrew':
      return installation.pinned && installation.formula !== undefined
        ? `Homebrew, pinned to ${installation.formula.slice('unt@'.length)}`
        : 'Homebrew';
    case 'winget':
      return 'winget';
    case 'script':
      return 'install script';
    case 'unknown':
      return 'unknown';
    case 'source':
      return 'source build';
  }
}

function updateJson(guide: UpdateGuide) {
  return {
    ...(guide.command === undefined ? {} : { command: guide.command }),
    ...(guide.download === undefined ? {} : { download: guide.download }),
  };
}

/** 새 버전을 알리고, 올리는 방법과 릴리스 노트 주소를 들여 써서 보여줍니다. */
function printGuide(output: Output, guide: UpdateGuide, latest: LatestRelease): void {
  output.summary(`unt ${latest.version} is available.`);
  if (guide.note !== undefined) {
    output.line(`  ${guide.note}`);
  }
  guide.steps.forEach((step, index) => {
    output.line(`${index === 0 ? '  Update: ' : '          '}${step}`);
  });
  output.line(`  Notes:  ${latest.url}`);
}
