import { createPartTimeMapper } from '../../domain/timing/partTimeMapper';
import type { TempoEvent } from '../../types/project';

/** 템포맵을 따르는 어레인지 화면의 마디·박자 격자입니다. 시간은 프로젝트 시작 기준 초입니다. */
export function createArrangementGrid(tempoMap: TempoEvent[], meter: [number, number], ppqn: number) {
  const mapper = createPartTimeMapper(tempoMap, meter, ppqn, 0);
  const beatTicks = ppqn * 4 / meter[1];
  const measureTicks = beatTicks * meter[0];
  return {
    beatsPerMeasure: meter[0],
    tickTime: mapper.tickToLocal,
    timeTick: (seconds: number) => mapper.localToTick(Math.max(0, seconds)),
    measureTicks,
    beatTicks,
    beatTime: (index: number) => mapper.tickToLocal(index * beatTicks),
    measureTime: (index: number) => mapper.tickToLocal(index * measureTicks),
    measureAt: (seconds: number) => Math.max(0, Math.floor(mapper.localToTick(Math.max(0, seconds)) / measureTicks)),
    snapTime: (seconds: number) => mapper.snapLocal(Math.max(0, seconds)),
  };
}

export type ArrangementGrid = ReturnType<typeof createArrangementGrid>;
