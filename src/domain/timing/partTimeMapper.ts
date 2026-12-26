import type { TempoEvent } from '../../types/project';
import { getCompiledTempoMap } from './timingCache';

export interface EditorBeat {
  index: number;
  measure: number;
  beat: number;
  localTime: number;
}

/** Local time is elapsed time since the displayed part's absolute start tick. */
export function createPartTimeMapper(tempoMap: TempoEvent[], meter: [number, number], ppqn: number, origin: number) {
  const uniform = tempoMap.length === 0 || (tempoMap.length === 1 && tempoMap[0].tick === 0);
  const secondsPerTick = (tempoMap[0]?.mpqn ?? 500000) / (ppqn * 1_000_000);
  const projection = getCompiledTempoMap(tempoMap, ppqn);
  const partStartSeconds = uniform ? origin * secondsPerTick : projection.tickToSeconds(origin);
  const tickToLocal = (tick: number) => uniform ? tick * secondsPerTick
    : projection.tickToSeconds(Math.max(0, origin + tick)) - partStartSeconds;
  const localToTick = (time: number) => uniform ? Math.round(time / secondsPerTick)
    : Math.round(projection.secondsToTick(time + partStartSeconds)) - origin;
  const beatTicks = ppqn * 4 / meter[1];
  const snapTick = (tick: number) => Math.round(Math.round((origin + tick) / beatTicks) * beatTicks) - origin;
  return {
    partStartSeconds, tickToLocal, localToTick,
    snapTick,
    /** 곡의 처음부터 step 간격인 격자에 파트 상대 Tick을 맞춥니다. */
    gridTick(tick: number, step: number, round: (value: number) => number) {
      return round((origin + tick) / step) * step - origin;
    },
    snapLocal(time: number) { return tickToLocal(snapTick(localToTick(time))); },
    beatDurationAt(time: number) {
      const tick = localToTick(time);
      return tickToLocal(tick + beatTicks) - tickToLocal(tick);
    },
    beatsThrough(durationTicks: number): EditorBeat[] {
      const beats: EditorBeat[] = [];
      if (!Number.isFinite(beatTicks) || beatTicks <= 0 || !Number.isFinite(durationTicks)) return beats;
      const last = Math.floor((origin + durationTicks) / beatTicks);
      for (let index = Math.ceil(origin / beatTicks); index <= last; index++) {
        beats.push({ index, measure: Math.floor(index / meter[0]) + 1, beat: index % meter[0],
          localTime: tickToLocal(Math.round(index * beatTicks) - origin) });
      }
      return beats;
    },
    rangeToLocal(startTick: number, length: number) {
      const startTime = tickToLocal(startTick);
      return { startTime, duration: tickToLocal(startTick + length) - startTime };
    },
    rangeToTicks(startTime: number, duration: number) {
      const startTick = localToTick(startTime);
      return { startTick, durationTicks: localToTick(startTime + duration) - startTick };
    },
    tickDelta(anchorTick: number, seconds: number) {
      return localToTick(tickToLocal(anchorTick) + seconds) - anchorTick;
    },
  };
}

export type PartTimeMapper = ReturnType<typeof createPartTimeMapper>;
