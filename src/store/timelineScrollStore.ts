import { useSyncExternalStore } from 'react';

/**
 * 어레인지 화면의 세로 스크롤 위치.
 *
 * 전역 UI reducer(useUIState) 밖에 두어, 스크롤할 때마다 앱 전체가 다시 렌더링되지 않게 한다.
 */
type Listener = () => void;

let scrollTop = 0;
const listeners = new Set<Listener>();

const getTimelineScrollTop = (): number => scrollTop;

export const setTimelineScrollTop = (value: number): void => {
  if (scrollTop === value) return;
  scrollTop = value;
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useTimelineScrollTop = (): number =>
  useSyncExternalStore(subscribe, getTimelineScrollTop, getTimelineScrollTop);
