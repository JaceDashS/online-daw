import { useMemo, useSyncExternalStore } from 'react';
import { getProject, subscribeToProjectChanges } from '../store/projectStore';
import { createArrangementGrid } from '../components/EventDisplay/arrangementGrid';
import { getPpqn, getTimeSignature } from '../utils/midiTickUtils';
import { clipEndTick } from '../domain/audio/audioClips';

/** 격자와 타임라인 폭을 바꾸는 값만 모은 문자열입니다. 같으면 다시 렌더링하지 않습니다. */
function readTimingKey(): string {
  const project = getProject();
  let endTick = 0;
  for (const part of project.midiParts) endTick = Math.max(endTick, part.startTick + part.durationTicks);
  for (const clip of project.audioClips ?? []) endTick = Math.max(endTick, clipEndTick(project, clip));
  return JSON.stringify([project.timing?.tempoMap ?? [], getTimeSignature(project), getPpqn(project), endTick]);
}

const subscribeTiming = (onChange: () => void) => subscribeToProjectChanges((event) => {
  if (event.type !== 'locator' && event.type !== 'master' && event.type !== 'todos' && event.type !== 'settings') onChange();
});

/** 템포맵을 따르는 격자와 마지막 클립이 끝나는 시각을 구독합니다. */
export function useArrangementTiming() {
  const key = useSyncExternalStore(subscribeTiming, readTimingKey, readTimingKey);
  return useMemo(() => {
    const [tempoMap, meter, ppqn, endTick] = JSON.parse(key);
    const grid = createArrangementGrid(tempoMap, meter, ppqn);
    return { grid, contentEndSeconds: grid.tickTime(endTick) };
  }, [key]);
}
