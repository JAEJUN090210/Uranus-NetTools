import { describe, expect, it } from 'vitest';

import { UserError } from '../../src/cli/errors';
import type { CommandGroup } from '../../src/cli/program';
import { runCommand } from '../../src/cli/run';
import { createVersionCommand, type VersionServices } from '../../src/commands/version';
import type { Installation } from '../../src/core/version/install';
import type { LatestRelease } from '../../src/core/version/release';
import { createTestRuntime } from '../helpers/runtime';

const NOTES = 'https://github.com/JAEJUN090210/Uranus-NetTools/releases/tag/v1.2.0';
const LATEST: LatestRelease = {
  version: '1.2.0',
  publishedAt: '2026-12-10T09:00:00Z',
  url: NOTES,
  assets: ['unt-1.2.0-linux-x64.tar.gz', 'unt-1.2.0-windows-x64.zip', 'unt_1.2.0_amd64.deb'],
};
const APT: Installation = { method: 'apt', path: '/usr/bin/unt', pinned: false };

interface Scenario {
  readonly version?: string;
  readonly installation?: Installation;
  /** GitHub의 답입니다. 에러면 조회가 그 에러로 실패합니다. */
  readonly latest?: LatestRelease | Error;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
}

async function version(args: string[], scenario: Scenario = {}) {
  let requests = 0;
  const services: VersionServices = {
    version: scenario.version ?? '1.1.2',
    arch: scenario.arch ?? 'x64',
    nodeVersion: 'v24.11.1',
    detectInstallation: () => Promise.resolve(scenario.installation ?? APT),
    fetchLatestRelease: () => {
      requests += 1;
      const latest = scenario.latest ?? LATEST;
      return latest instanceof Error ? Promise.reject(latest) : Promise.resolve(latest);
    },
  };
  const groups: readonly CommandGroup[] = [
    { heading: 'Other:', commands: [(runtime) => createVersionCommand(runtime, services)] },
  ];
  const { runtime, stdout, stderr } = createTestRuntime({ platform: scenario.platform ?? 'linux' });
  const code = await runCommand(['version', ...args], runtime, groups);
  return { code, stdout: stdout(), stderr: stderr(), requests };
}

describe('unt version', () => {
  it('shows the version, platform and install method without going online', async () => {
    const { code, stdout, requests } = await version([]);

    expect(code).toBe(0);
    expect(requests).toBe(0);
    expect(stdout).toBe(
      [
        'Version    1.1.2',
        'Platform   linux-x64 (Node.js v24.11.1)',
        'Installed  apt (/usr/bin/unt)',
        '',
      ].join('\n'),
    );
  });

  it('prints the same as JSON', async () => {
    const { stdout, requests } = await version(['--json']);

    expect(requests).toBe(0);
    expect(JSON.parse(stdout) as unknown).toEqual({
      version: '1.1.2',
      platform: 'linux-x64',
      node: 'v24.11.1',
      install: { method: 'apt', path: '/usr/bin/unt', pinned: false },
    });
  });

  it('tells how to update when a newer release exists', async () => {
    const { code, stdout, requests } = await version(['--check']);

    expect(code).toBe(0);
    expect(requests).toBe(1);
    expect(stdout).toBe(
      [
        'Version    1.1.2',
        'Latest     1.2.0 (released 2026-12-10)',
        'Platform   linux-x64 (Node.js v24.11.1)',
        'Installed  apt (/usr/bin/unt)',
        '',
        '▸ unt 1.2.0 is available.',
        '  Update: sudo apt update && sudo apt install --only-upgrade unt',
        `  Notes:  ${NOTES}`,
        '',
      ].join('\n'),
    );
  });

  it('adds the update to the JSON', async () => {
    const { code, stdout } = await version(['--check', '--json']);

    expect(code).toBe(0);
    expect(JSON.parse(stdout) as unknown).toEqual({
      version: '1.1.2',
      platform: 'linux-x64',
      node: 'v24.11.1',
      install: { method: 'apt', path: '/usr/bin/unt', pinned: false },
      latest: { version: '1.2.0', publishedAt: '2026-12-10T09:00:00Z', url: NOTES },
      updateAvailable: true,
      update: { command: 'sudo apt update && sudo apt install --only-upgrade unt' },
    });
  });

  it('says when this is the latest version', async () => {
    const { code, stdout } = await version(['--check'], { version: '1.2.0' });

    expect(code).toBe(0);
    expect(stdout).toMatch(/^Latest\s+1\.2\.0 \(released 2026-12-10\)$/m);
    expect(stdout.endsWith('\n✔ unt 1.2.0 is the latest version.\n')).toBe(true);
    expect(stdout).not.toContain('Update:');
  });

  it('leaves the update out of the JSON when there is none', async () => {
    const { stdout } = await version(['--check', '--json'], { version: '1.2.0' });
    const data = JSON.parse(stdout) as Record<string, unknown>;

    expect(data.updateAvailable).toBe(false);
    expect(data).not.toHaveProperty('update');
  });

  it('says when this build is newer than the latest release', async () => {
    const { code, stdout } = await version(['--check'], { version: '1.3.0' });

    expect(code).toBe(0);
    expect(stdout).toContain('✔ unt 1.3.0 is newer than the latest release (1.2.0).');
  });

  it('shows the release without a date when GitHub gives none', async () => {
    const { stdout } = await version(['--check'], {
      latest: { ...LATEST, publishedAt: undefined },
    });

    expect(stdout).toMatch(/^Latest\s+1\.2\.0$/m);
  });

  it('explains how to leave a pinned Homebrew formula', async () => {
    const path = '/opt/homebrew/Cellar/unt@1.0.1/1.0.1/bin/unt';
    const { stdout } = await version(['--check'], {
      version: '1.0.1',
      platform: 'darwin',
      arch: 'arm64',
      installation: { method: 'homebrew', path, pinned: true, formula: 'unt@1.0.1' },
    });

    expect(stdout).toContain(`Installed  Homebrew, pinned to 1.0.1 (${path})`);
    expect(stdout).toContain(
      [
        '▸ unt 1.2.0 is available.',
        '  This install is pinned to 1.0.1. To move to the latest version:',
        '  Update: brew uninstall unt@1.0.1 && brew install jaejun090210/tap/unt',
      ].join('\n'),
    );
  });

  it('marks a held apt package', async () => {
    const { stdout } = await version([], { installation: { ...APT, pinned: true } });

    expect(stdout).toContain('Installed  apt, held (/usr/bin/unt)');
  });

  it('hands out the new .deb when unt came from a .deb file', async () => {
    const download =
      'https://github.com/JAEJUN090210/Uranus-NetTools/releases/download/v1.2.0/unt_1.2.0_amd64.deb';
    const installation: Installation = { method: 'deb', path: '/usr/bin/unt', pinned: false };
    const { stdout } = await version(['--check'], { installation });
    const json = await version(['--check', '--json'], { installation });

    expect(stdout).toContain('Installed  deb package (/usr/bin/unt)');
    expect(stdout).toContain(
      [
        `  Update: download ${download}`,
        '          and run sudo apt install ./unt_1.2.0_amd64.deb',
        `  Notes:  ${NOTES}`,
      ].join('\n'),
    );
    expect((JSON.parse(json.stdout) as { update: unknown }).update).toEqual({
      command: 'sudo apt install ./unt_1.2.0_amd64.deb',
      download,
    });
  });

  it('gives the file to download when the install method is unknown', async () => {
    const { stdout } = await version(['--check'], {
      installation: { method: 'unknown', path: '/opt/tools/unt', pinned: false },
    });

    expect(stdout).toContain('Installed  unknown (/opt/tools/unt)');
    expect(stdout).toContain(
      [
        '  Update: download https://github.com/JAEJUN090210/Uranus-NetTools/releases/download/v1.2.0/unt-1.2.0-linux-x64.tar.gz',
        '          and replace /opt/tools/unt with the unt inside',
      ].join('\n'),
    );
  });

  it('warns winget users that new versions arrive late, unless --quiet', async () => {
    const installation: Installation = {
      method: 'winget',
      path: 'C:\\Users\\Alice\\AppData\\Local\\Microsoft\\WinGet\\Links\\unt.exe',
      pinned: false,
    };
    const hint =
      'winget gets new versions after Microsoft reviews them, which can take a few days.';
    const normal = await version(['--check'], { platform: 'win32', installation });
    const quiet = await version(['--check', '--quiet'], { platform: 'win32', installation });

    // 테스트 환경의 Windows 콘솔은 유니코드 기호 대신 ASCII를 씁니다.
    expect(normal.stdout).toContain('> unt 1.2.0 is available.');
    expect(normal.stdout).toContain('  Update: winget upgrade JAEJUN090210.UranusNetTools');
    expect(normal.stdout).toContain(hint);
    expect(quiet.stdout).toContain('  Update: winget upgrade JAEJUN090210.UranusNetTools');
    expect(quiet.stdout).not.toContain(hint);
  });

  it('fails with the reason when GitHub cannot be asked', async () => {
    const reason = 'GitHub API rate limit reached for this IP address; try again after 15:42';
    const { code, stdout, stderr } = await version(['--check'], {
      latest: new UserError(reason),
    });

    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toBe(`✖ ${reason}\n`);
  });

  it('reports the failure as JSON with --json', async () => {
    const { code, stdout, stderr } = await version(['--check', '--json'], {
      latest: new UserError('cannot reach api.github.com (ENOTFOUND)'),
    });

    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(JSON.parse(stderr) as unknown).toEqual({
      error: 'cannot reach api.github.com (ENOTFOUND)',
    });
  });
});
