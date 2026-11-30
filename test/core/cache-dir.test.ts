import { describe, expect, it } from 'vitest';

import { cacheDirectory } from '../../src/core/cache-dir';

describe('cacheDirectory', () => {
  it('uses UNT_CACHE_DIR when it is set', () => {
    expect(cacheDirectory({ UNT_CACHE_DIR: '/tmp/unt' }, 'linux', '/home/me')).toBe('/tmp/unt');
    expect(cacheDirectory({ UNT_CACHE_DIR: 'D:\\cache' }, 'win32', 'C:\\Users\\me')).toBe(
      'D:\\cache',
    );
  });

  it('follows the XDG base directory rules on Linux', () => {
    expect(cacheDirectory({}, 'linux', '/home/me')).toBe('/home/me/.cache/unt');
    expect(cacheDirectory({ XDG_CACHE_HOME: '/var/cache/me' }, 'linux', '/home/me')).toBe(
      '/var/cache/me/unt',
    );
    // 규격대로 상대 경로는 무시합니다.
    expect(cacheDirectory({ XDG_CACHE_HOME: 'cache' }, 'linux', '/home/me')).toBe(
      '/home/me/.cache/unt',
    );
  });

  it('uses Library/Caches on macOS', () => {
    expect(cacheDirectory({ XDG_CACHE_HOME: '/x' }, 'darwin', '/Users/me')).toBe(
      '/Users/me/Library/Caches/unt',
    );
  });

  it('uses the local app data folder on Windows', () => {
    expect(
      cacheDirectory({ LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, 'win32', 'C:\\Users\\me'),
    ).toBe('C:\\Users\\me\\AppData\\Local\\unt\\cache');
    expect(cacheDirectory({}, 'win32', 'C:\\Users\\me')).toBe(
      'C:\\Users\\me\\AppData\\Local\\unt\\cache',
    );
  });

  it('ignores settings that are empty', () => {
    expect(cacheDirectory({ UNT_CACHE_DIR: '  ', XDG_CACHE_HOME: '' }, 'linux', '/home/me')).toBe(
      '/home/me/.cache/unt',
    );
  });
});
