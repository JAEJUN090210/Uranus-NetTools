/** GitHub Pages 사이트의 주소와 그 안의 apt 저장소 설정입니다. build-apt-repo.ts와 build-site.ts가 함께 씁니다. */
export const PAGES_URL = 'https://jaejun090210.github.io/Uranus-NetTools';
export const APT_SUITE = 'stable';
export const APT_COMPONENT = 'main';
export const APT_KEY_FILE = 'uranus-nettools.gpg';
/**
 * apt 저장소에 남길 버전 수입니다. 이전 버전은 apt install unt=<버전>으로 설치합니다.
 * 버전마다 .deb 두 개(amd64, arm64)로 약 67MB이고 Pages 사이트는 1GB까지라 오래된 버전부터 뺍니다.
 */
export const APT_VERSIONS = 10;
