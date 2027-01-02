/**
 * 앱 버전 메타데이터 (단일 원본: package.json "version" -> vite.config.ts define 주입)
 */
export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : '1.0.0';

export const APP_COMMIT: string =
  typeof __APP_COMMIT__ !== 'undefined' && __APP_COMMIT__ ? __APP_COMMIT__ : 'dev';

export const APP_BUILD_DATE: string =
  typeof __APP_BUILD_DATE__ !== 'undefined' && __APP_BUILD_DATE__ ? __APP_BUILD_DATE__ : '';

/**
 * 설정 화면 하단 푸터 및 클립보드 복사용 1줄 버전 문자열을 생성한다.
 */
export function formatAppVersionFooter(isNative: boolean): string {
  const platform = isNative ? 'iOS' : 'Web';
  const commitPart = APP_COMMIT && APP_COMMIT !== 'dev' ? ` (${APP_COMMIT})` : '';
  const datePart = APP_BUILD_DATE ? ` · ${APP_BUILD_DATE}` : '';
  return `Dress Circle v${APP_VERSION}${commitPart} · ${platform}${datePart}`;
}
