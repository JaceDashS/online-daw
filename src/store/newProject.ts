import { createInitialProject } from './projectState';
import type { Project, Track } from '../types/project';

const BARS = 8;

/** File, New의 빈 프로젝트: 앱을 처음 열었을 때와 같은 상태입니다. */
export const createEmptyProject = (): Project => createInitialProject();

/** File, New의 Drums + Bass + Lead: 빈 8마디 파트를 하나씩 가진 트랙 세 개입니다. */
export const createBandProject = (): Project => {
  const base = createInitialProject();
  const { ppqn, timeSigMap } = base.timing!;
  const durationTicks = BARS * ppqn * 4 * timeSigMap[0].num / timeSigMap[0].den;
  const tracks: Track[] = ([['Drums', 'drum'], ['Bass', 'bass'], ['Lead', 'lead']] as const)
    .map(([name, instrument], index) => ({
      ...base.tracks[0],
      id: `track-${index + 1}`,
      name,
      instrument,
      effects: [],
    }));
  return {
    ...base,
    tracks,
    midiParts: tracks.map(track => ({
      id: `part-${track.id}`,
      trackId: track.id,
      startTick: 0,
      durationTicks,
      notes: [],
    })),
  };
};
