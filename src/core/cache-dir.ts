import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

function setting(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

/**
 * unt가 내려받은 데이터를 두는 캐시 폴더입니다. UNT_CACHE_DIR이 있으면 그 폴더를 쓰고, 없으면 운영체제 관례를 따릅니다.
 * Linux: $XDG_CACHE_HOME/unt(없으면 ~/.cache/unt), macOS: ~/Library/Caches/unt, Windows: %LOCALAPPDATA%\unt\cache
 */
export function cacheDirectory(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  home: string = homedir(),
): string {
  const custom = setting(env.UNT_CACHE_DIR);
  if (custom !== undefined) {
    return custom;
  }
  if (platform === 'win32') {
    const local = setting(env.LOCALAPPDATA) ?? win32.join(home, 'AppData', 'Local');
    return win32.join(local, 'unt', 'cache');
  }
  if (platform === 'darwin') {
    return posix.join(home, 'Library', 'Caches', 'unt');
  }
  // XDG 규격은 상대 경로로 적힌 값을 무시하라고 합니다.
  const xdg = setting(env.XDG_CACHE_HOME);
  return posix.join(
    xdg !== undefined && posix.isAbsolute(xdg) ? xdg : posix.join(home, '.cache'),
    'unt',
  );
}
