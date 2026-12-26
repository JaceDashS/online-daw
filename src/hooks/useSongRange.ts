import { useMemo, useSyncExternalStore } from 'react';
import { getProject, subscribeToProjectChanges } from '../store/projectStore';
import { readSongRange, songRangeSeconds } from '../domain/songRange';

/** 범위의 tick과 템포맵을 따른 초를 문자열 하나로 읽습니다. 같으면 다시 렌더링하지 않습니다. */
function readRangeKey(): string {
  const project = getProject();
  const range = readSongRange(project);
  if (!range) return '';
  const { start, end } = songRangeSeconds(project, range);
  return `${range.startTick},${range.endTick},${start},${end}`;
}

const subscribe = (onChange: () => void) => subscribeToProjectChanges((event) => {
  if (event.type !== 'master') onChange();
});

/** 곡의 범위를 구독합니다. 범위가 없으면 null입니다. */
export function useSongRange() {
  const key = useSyncExternalStore(subscribe, readRangeKey, readRangeKey);
  return useMemo(() => {
    if (!key) return null;
    const [startTick, endTick, start, end] = key.split(',').map(Number);
    return { startTick, endTick, start, end };
  }, [key]);
}
