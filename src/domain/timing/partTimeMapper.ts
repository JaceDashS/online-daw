import type { TempoEvent } from '../../types/project';
import { getCachedTicksToSeconds as ticksToSeconds, getCachedSecondsToTicks as secondsToTicks } from './timingCache';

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
  const partStartSeconds = uniform ? origin * secondsPerTick : ticksToSeconds(origin, 0, tempoMap, meter, ppqn).startTime;
  const tickToLocal = (tick: number) => uniform ? tick * secondsPerTick
    : ticksToSeconds(origin + tick, 0, tempoMap, meter, ppqn).startTime - partStartSeconds;
  const localToTick = (time: number) => uniform ? Math.round(time / secondsPerTick)
    : secondsToTicks(time + partStartSeconds, 0, tempoMap, meter, ppqn).startTick - origin;
  const beatTicks = ppqn * 4 / meter[1];
  const snapTick = (tick: number) => Math.round(Math.round((origin + tick) / beatTicks) * beatTicks) - origin;
  return {
    partStartSeconds, tickToLocal, localToTick,
    snapTick,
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
