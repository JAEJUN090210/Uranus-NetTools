import { describe, expect, it } from 'vitest';

import type { Installation, InstallMethod } from '../../../src/core/version/install';
import type { LatestRelease } from '../../../src/core/version/release';
import { releaseTarget, type SystemTarget, updateGuide } from '../../../src/core/version/update';

const DOWNLOAD = 'https://github.com/JAEJUN090210/Uranus-NetTools/releases/download/v1.2.0';
const LATEST: LatestRelease = {
  version: '1.2.0',
  publishedAt: '2026-12-10T09:00:00Z',
  url: 'https://github.com/JAEJUN090210/Uranus-NetTools/releases/tag/v1.2.0',
  assets: [
    'SHA256SUMS',
    'unt-1.2.0-linux-arm64.tar.gz',
    'unt-1.2.0-linux-x64.tar.gz',
    'unt-1.2.0-macos-arm64.tar.gz',
    'unt-1.2.0-macos-x64.tar.gz',
    'unt-1.2.0-windows-x64.zip',
    'unt_1.2.0_amd64.deb',
    'unt_1.2.0_arm64.deb',
  ],
};
const LINUX: SystemTarget = { platform: 'linux', arch: 'x64' };
const APT_UPGRADE = 'sudo apt update && sudo apt install --only-upgrade unt';

function installed(
  method: InstallMethod,
  path: string,
  extra: Partial<Installation> = {},
): Installation {
  return { method, path, pinned: false, ...extra };
}

describe('releaseTarget', () => {
  it.each([
    { system: { platform: 'win32', arch: 'x64' }, target: 'windows-x64' },
    { system: { platform: 'darwin', arch: 'arm64' }, target: 'macos-arm64' },
    { system: { platform: 'linux', arch: 'arm64' }, target: 'linux-arm64' },
  ] as const)('names $system.platform $system.arch $target', ({ system, target }) => {
    expect(releaseTarget(system)).toBe(target);
  });
});

describe('updateGuide', () => {
  it('upgrades only unt through apt', () => {
    expect(updateGuide(installed('apt', '/usr/bin/unt'), LATEST, LINUX)).toEqual({
      command: APT_UPGRADE,
      steps: [APT_UPGRADE],
    });
  });

  it('releases an apt hold first', () => {
    const guide = updateGuide(installed('apt', '/usr/bin/unt', { pinned: true }), LATEST, LINUX);

    expect(guide.command).toBe(`sudo apt-mark unhold unt && ${APT_UPGRADE}`);
    expect(guide.note).toBe(
      'This install is held by apt-mark hold. To move to the latest version:',
    );
  });

  it.each([
    { arch: 'x64', file: 'unt_1.2.0_amd64.deb' },
    { arch: 'arm64', file: 'unt_1.2.0_arm64.deb' },
  ])('hands out the new .deb for $arch', ({ arch, file }) => {
    expect(
      updateGuide(installed('deb', '/usr/bin/unt'), LATEST, { platform: 'linux', arch }),
    ).toEqual({
      command: `sudo apt install ./${file}`,
      download: `${DOWNLOAD}/${file}`,
      steps: [`download ${DOWNLOAD}/${file}`, `and run sudo apt install ./${file}`],
    });
  });

  it('releases the hold of a .deb install too', () => {
    const guide = updateGuide(installed('deb', '/usr/bin/unt', { pinned: true }), LATEST, LINUX);

    expect(guide.command).toBe(
      'sudo apt-mark unhold unt && sudo apt install ./unt_1.2.0_amd64.deb',
    );
    expect(guide.note).toContain('apt-mark hold');
  });

  it('upgrades the Homebrew formula', () => {
    const path = '/opt/homebrew/Cellar/unt/1.1.2/bin/unt';
    const guide = updateGuide(installed('homebrew', path, { formula: 'unt' }), LATEST, {
      platform: 'darwin',
      arch: 'arm64',
    });

    expect(guide).toEqual({ command: 'brew upgrade unt', steps: ['brew upgrade unt'] });
  });

  it('moves a pinned formula to the latest one', () => {
    const path = '/opt/homebrew/Cellar/unt@1.0.1/1.0.1/bin/unt';
    const guide = updateGuide(
      installed('homebrew', path, { pinned: true, formula: 'unt@1.0.1' }),
      LATEST,
      { platform: 'darwin', arch: 'arm64' },
    );

    expect(guide).toEqual({
      command: 'brew uninstall unt@1.0.1 && brew install jaejun090210/tap/unt',
      steps: ['brew uninstall unt@1.0.1 && brew install jaejun090210/tap/unt'],
      note: 'This install is pinned to 1.0.1. To move to the latest version:',
    });
  });

  it('upgrades the winget package', () => {
    const guide = updateGuide(installed('winget', 'C:\\WinGet\\Packages\\unt.exe'), LATEST, {
      platform: 'win32',
      arch: 'x64',
    });

    expect(guide.command).toBe('winget upgrade JAEJUN090210.UranusNetTools');
  });

  it.each([
    {
      path: '/home/alice/.local/bin/unt',
      command: 'curl -fsSL https://jaejun090210.github.io/Uranus-NetTools/install.sh | sh',
    },
    {
      path: '/usr/local/bin/unt',
      command: 'curl -fsSL https://jaejun090210.github.io/Uranus-NetTools/install.sh | sudo sh',
    },
  ])('runs the install script again for $path', ({ path, command }) => {
    expect(updateGuide(installed('script', path), LATEST, LINUX).command).toBe(command);
  });

  it('runs the PowerShell install script on Windows', () => {
    const path = 'C:\\Users\\Alice\\AppData\\Local\\Programs\\unt\\unt.exe';
    const guide = updateGuide(installed('script', path), LATEST, {
      platform: 'win32',
      arch: 'x64',
    });

    expect(guide.command).toBe(
      'irm https://jaejun090210.github.io/Uranus-NetTools/install.ps1 | iex',
    );
  });

  it('rebuilds a source checkout', () => {
    const guide = updateGuide(installed('source', '/home/alice/unt/dist/unt.cjs'), LATEST, LINUX);

    expect(guide.command).toBe('git pull && npm install && npm run build');
  });

  it('hands out the archive for this platform when the method is unknown', () => {
    expect(updateGuide(installed('unknown', '/opt/tools/unt'), LATEST, LINUX)).toEqual({
      download: `${DOWNLOAD}/unt-1.2.0-linux-x64.tar.gz`,
      steps: [
        `download ${DOWNLOAD}/unt-1.2.0-linux-x64.tar.gz`,
        'and replace /opt/tools/unt with the unt inside',
      ],
    });
  });

  it('hands out the zip on Windows', () => {
    const guide = updateGuide(installed('unknown', 'D:\\tools\\unt.exe'), LATEST, {
      platform: 'win32',
      arch: 'x64',
    });

    expect(guide.steps).toEqual([
      `download ${DOWNLOAD}/unt-1.2.0-windows-x64.zip`,
      'and replace D:\\tools\\unt.exe with the unt.exe inside',
    ]);
  });

  it('points to the release page when there is no build for this platform', () => {
    const guide = updateGuide(installed('unknown', '/usr/local/bin/unt'), LATEST, {
      platform: 'freebsd',
      arch: 'x64',
    });

    expect(guide).toEqual({
      download: LATEST.url,
      steps: [
        `download the build for freebsd-x64 from ${LATEST.url}`,
        'and replace /usr/local/bin/unt with the unt inside',
      ],
    });
  });
});
