/**
 * 메인 스레드와 Worker는 `performance.now()`의 원점이 서로 다르므로, 주고받는 시각은
 * `timeOrigin`을 더한 값(밀리초)으로 표현한다.
 */
export function toSharedTime(localNow: number): number {
  return performance.timeOrigin + localNow;
}

export function toLocalTime(sharedTime: number): number {
  return sharedTime - performance.timeOrigin;
}
