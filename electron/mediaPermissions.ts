/**
 * 마이크와 출력 장치 권한은 앱 자신의 페이지에만 허용합니다.
 * 처리기를 두지 않으면 Electron은 모든 권한을 허용하므로, 다른 권한의 동작은 그대로 둡니다.
 */
export interface MediaPermissionRequest {
  permission: string;
  /** 요청한 프레임의 주소 */
  url: string;
  isMainWindow: boolean;
  isMainFrame: boolean;
  /** `media` 요청이 원하는 종류 */
  mediaTypes?: readonly string[];
}

const GUARDED = new Set(['media', 'speaker-selection']);

export function isAppPage(url: string, appUrl: string): boolean {
  try {
    const page = new URL(url);
    const app = new URL(appUrl);
    // file: 주소는 origin으로 구분되지 않으므로 파일 경로까지 같아야 합니다.
    if (app.protocol === 'file:') return page.protocol === 'file:' && page.pathname === app.pathname;
    return page.origin === app.origin;
  } catch {
    return false;
  }
}

export function allowPermission(request: MediaPermissionRequest, appUrl: string): boolean {
  if (!GUARDED.has(request.permission)) return true;
  // 카메라는 쓰지 않습니다.
  if (request.mediaTypes?.includes('video')) return false;
  return Boolean(request.isMainWindow && request.isMainFrame) && isAppPage(request.url, appUrl);
}
