/**
 * 초대 링크: 앱 주소의 `?room=1234`. 링크는 Join 입력칸을 채우기만 하고 참가하지 않습니다.
 */
const PARAM = 'room';
let pending: string | null = null;

/** 시작할 때 한 번 읽고, 주소에서는 바로 지웁니다. */
export function captureInviteCode(): void {
  const url = new URL(window.location.href);
  const code = url.searchParams.get(PARAM);
  if (code === null) return;
  url.searchParams.delete(PARAM);
  window.history.replaceState(window.history.state, '', url);
  if (/^\d{4}$/.test(code)) pending = code;
}

export const getInviteCode = (): string | null => pending;

export function clearInviteCode(): void {
  pending = null;
}

/** index.html이 선언한 공개 웹 주소. 데스크톱 앱처럼 화면 주소를 보낼 수 없을 때 씁니다. */
function publicAppUrl(): string | null {
  return document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href ?? null;
}

export function buildInviteLink(
  code: string,
  page: { protocol: string; origin: string; pathname: string } = window.location,
  desktop: boolean = Boolean(window.__ELECTRON__),
  fallback: () => string | null = publicAppUrl,
): string | null {
  const web = !desktop && (page.protocol === 'http:' || page.protocol === 'https:');
  const base = web ? page.origin + page.pathname : fallback();
  if (!base) return null;
  const url = new URL(base);
  url.searchParams.set(PARAM, code);
  return url.href;
}
