import { useCallback, useLayoutEffect, useRef } from 'react';

/**
 * preventDefault가 동작하는 휠 리스너를 붙이는 ref를 돌려줍니다.
 *
 * @remarks
 * - React의 onWheel은 passive 리스너라서 스크롤을 막을 수 없습니다.
 * - 리스너는 요소가 붙을 때 한 번만 등록하고 떨어질 때 해제하며, 항상 마지막 렌더의 핸들러를 부릅니다.
 */
export function useNonPassiveWheel<T extends HTMLElement>(handler: (event: WheelEvent) => void) {
  const handlerRef = useRef(handler);
  useLayoutEffect(() => {
    handlerRef.current = handler;
  });
  return useCallback((element: T | null) => {
    if (!element) return;
    const listener = (event: WheelEvent) => handlerRef.current(event);
    element.addEventListener('wheel', listener, { passive: false });
    return () => element.removeEventListener('wheel', listener);
  }, []);
}
