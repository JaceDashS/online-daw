import { useSyncExternalStore } from 'react';

/**
 * 어레인지 화면에서 마우스가 올라가 있는 미디파트 ID.
 *
 * 전역 UI reducer(useUIState) 밖에 두어, 파트 위를 오갈 때마다 앱 전체가 다시 렌더링되지 않게 한다.
 * 필요한 컴포넌트만 이 store를 구독한다 (EventDisplay: ID, Toolbar: 호버 여부).
 */
type Listener = () => void;

let hoveredPartId: string | null = null;
const listeners = new Set<Listener>();

export const getHoveredPartId = (): string | null => hoveredPartId;

export const setHoveredPartId = (partId: string | null): void => {
  if (hoveredPartId === partId) return;
  hoveredPartId = partId;
  listeners.forEach((listener) => listener());
};

export const subscribeHoveredPartId = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** 호버된 파트 ID를 구독합니다. */
export const useHoveredPartId = (): string | null =>
  useSyncExternalStore(subscribeHoveredPartId, getHoveredPartId, getHoveredPartId);

const getIsHoveringPart = (): boolean => hoveredPartId !== null;

/** 파트 위에 마우스가 있는지 여부만 구독합니다 (다른 파트로 옮겨갈 때는 다시 렌더링하지 않음). */
export const useIsHoveringPart = (): boolean =>
  useSyncExternalStore(subscribeHoveredPartId, getIsHoveringPart, getIsHoveringPart);
