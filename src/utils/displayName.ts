/**
 * 방에서 보이는 이름입니다. 이 컴퓨터(localStorage)에만 두고 서버에는 보내지 않으며, 기본은 빈 값입니다.
 */
const STORAGE_KEY = 'online-sequencer-display-name';
export const DISPLAY_NAME_LIMIT = 24;

const listeners = new Set<() => void>();
let cached: string | null = null;

/** 입력한 값과 상대가 보낸 값 모두 이 규칙을 거칩니다. */
export function normalizeDisplayName(value: unknown): string {
  if (typeof value !== 'string') return '';
  // 제어 문자와 글자 방향을 바꾸는 문자는 뺍니다.
  const cleaned = value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '').trim();
  return Array.from(cleaned).slice(0, DISPLAY_NAME_LIMIT).join('').trim();
}

export function getDisplayName(): string {
  if (cached === null) {
    try {
      cached = normalizeDisplayName(localStorage.getItem(STORAGE_KEY));
    } catch {
      cached = '';
    }
  }
  return cached;
}

export function setDisplayName(value: string): void {
  const next = normalizeDisplayName(value);
  if (next === getDisplayName()) return;
  cached = next;
  try {
    if (next) localStorage.setItem(STORAGE_KEY, next);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 저장 실패: 이번 실행에서만 씁니다.
  }
  listeners.forEach(listener => listener());
}

export function subscribeDisplayName(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
