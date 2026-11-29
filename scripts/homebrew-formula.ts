import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import pkg from '../package.json' with { type: 'json' };
import {
  archiveName,
  archivesFor,
  HOMEBREW_TARGETS,
  renderFormula,
  type Archive,
  type HomebrewTarget,
} from './lib/homebrew';
import { fetchChecksums, listReleases, releasesBefore, releaseUrl } from './lib/releases';

// 사용법: tsx scripts/homebrew-formula.ts [--base-url <주소>] [--earlier]
// dist/release의 macOS·Linux 압축 파일로 Homebrew formula를 dist/homebrew에 만듭니다.
//   unt.rb          최신 버전입니다. brew upgrade가 이 formula를 따라갑니다.
//   unt@<버전>.rb   그 버전에 고정한 formula입니다. brew install jaejun090210/tap/unt@1.0.1처럼 설치합니다.
// --earlier를 주면 GitHub에 게시된 이전 릴리스의 unt@<버전>.rb도 각 릴리스의 SHA256SUMS로 만듭니다.
// 주소를 주지 않으면 이 버전의 GitHub Release 주소를 씁니다. PR에서는 file:// 주소로 실제 설치를 시험합니다.

const ROOT = resolve(import.meta.dirname, '..');
const RELEASE = join(ROOT, 'dist', 'release');
const OUTPUT = join(ROOT, 'dist', 'homebrew');

const { values } = parseArgs({
  options: { 'base-url': { type: 'string' }, earlier: { type: 'boolean' } },
});
const baseUrl = values['base-url'] ?? releaseUrl(pkg.version);
// Homebrew는 GitHub Release 주소의 /download/v<버전>/에서 버전을 읽으므로 보통은 version 줄이 필요 없고,
// 있으면 audit이 중복이라고 막습니다. 다른 주소를 쓰면 파일 이름의 arm64에서 64를 버전으로 읽어서 직접 적습니다.
const version = values['base-url'] === undefined ? undefined : pkg.version;

/** 이번 버전의 압축 파일 주소와, dist/release의 파일로 계산한 체크섬입니다. */
function localArchive(target: HomebrewTarget): Archive {
  const file = archiveName(pkg.version, target);
  const path = join(RELEASE, file);
  if (!existsSync(path)) {
    throw new Error(`${file} is missing from dist/release`);
  }
  return {
    url: `${baseUrl}/${file}`,
    sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
  };
}

/** 파일 이름과 내용입니다. */
const formulae = new Map<string, string>();
const archives = archivesFor(localArchive);
formulae.set('unt.rb', renderFormula({ name: 'unt', version, archives }));
formulae.set(
  `unt@${pkg.version}.rb`,
  renderFormula({ name: `unt@${pkg.version}`, version, archives }),
);

if (values.earlier === true) {
  for (const release of releasesBefore(await listReleases(), pkg.version)) {
    const files = HOMEBREW_TARGETS.map((target) => archiveName(release.version, target));
    if (!files.every((file) => release.assets.includes(file))) {
      // 실행 파일은 1.0.1부터 올라갑니다.
      console.log(`skipping ${release.version}: its release has no macOS and Linux archives`);
      continue;
    }
    const base = releaseUrl(release.version);
    const checksums = await fetchChecksums(base);
    const earlier = archivesFor((target) => {
      const file = archiveName(release.version, target);
      const sha256 = checksums.get(file);
      if (sha256 === undefined) {
        throw new Error(`${file} is missing from the SHA256SUMS of ${release.version}`);
      }
      return { url: `${base}/${file}`, sha256 };
    });
    formulae.set(
      `unt@${release.version}.rb`,
      renderFormula({ name: `unt@${release.version}`, archives: earlier }),
    );
  }
}

rmSync(OUTPUT, { recursive: true, force: true });
mkdirSync(OUTPUT, { recursive: true });
for (const [file, content] of formulae) {
  writeFileSync(join(OUTPUT, file), content);
}
console.log(`${[...formulae.keys()].join(', ')} written to ${OUTPUT} (${baseUrl})`);
