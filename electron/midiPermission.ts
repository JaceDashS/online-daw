/**
 * MIDI 권한. 앱의 페이지에만 허용합니다.
 * Electron은 SysEx 없이 요청해도 `midiSysex`로 묻기 때문에 둘을 구분할 수 없습니다. 앱은 `sysex: false`로만 요청합니다.
 * 다른 권한은 핸들러가 없을 때의 Electron 기본값(허용)을 그대로 둡니다.
 */
export function decidePermission(permission: string, requestingUrl: string, appUrl: string): boolean {
  if (permission !== 'midi' && permission !== 'midiSysex') return true;
  try {
    const requested = new URL(requestingUrl);
    const app = new URL(appUrl);
    // file://의 origin은 모두 같으므로 앱의 파일인지까지 본다. 해시 라우트는 경로가 아니다.
    return requested.protocol === 'file:' || app.protocol === 'file:'
      ? requested.protocol === app.protocol && requested.pathname === app.pathname
      : requested.origin === app.origin;
  } catch {
    return false;
  }
}
