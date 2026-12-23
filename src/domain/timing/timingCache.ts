/**
 * 시간 변환 진입점
 *
 * @remarks
 * - 마디 변환은 단순 산술이라 바로 계산합니다.
 * - 초 변환은 컴파일한 템포맵 하나를 재사용합니다.
 */

import type { TempoEvent } from '../../types/project';
import * as timingConversions from './timingConversions';

/**
 * 캐시 하나에 보관할 최대 항목 수.
 * 변환 결과는 더 이상 보관하지 않으므로 캐시 통계는 항상 이 상한 안에 있다.
 */
export const MAX_CACHE_ENTRIES = 5000;

let compiledEntry: {
  ppqn: number;
  events: number[];
  value: ReturnType<typeof timingConversions.compileTempoMap>;
} | undefined;

// 템포맵 배열과 이벤트는 제자리에서 수정되므로(updateBpm 등) 객체 참조가 아닌 값을 비교한다.
function isCompiledFor(tempoMap: TempoEvent[], ppqn: number): boolean {
  if (!compiledEntry || compiledEntry.ppqn !== ppqn) return false;
  const { events } = compiledEntry;
  if (events.length !== tempoMap.length * 2) return false;
  for (let i = 0; i < tempoMap.length; i += 1) {
    if (events[i * 2] !== tempoMap[i].tick || events[i * 2 + 1] !== tempoMap[i].mpqn) return false;
  }
  return true;
}

export function getCompiledTempoMap(tempoMap: TempoEvent[], ppqn: number) {
  if (!isCompiledFor(tempoMap, ppqn)) {
    compiledEntry = {
      ppqn,
      events: tempoMap.flatMap(event => [event.tick, event.mpqn]),
      value: timingConversions.compileTempoMap(tempoMap, ppqn),
    };
  }
  return compiledEntry!.value;
}

/**
 * measureToTicks 호출
 * 
 * @param measureStart - 시작 마디 위치
 * @param measureDuration - 마디 단위 길이
 * @param timeSignature - 타임 시그니처 [beatsPerMeasure, beatUnit]
 * @param ppqn - Pulses Per Quarter Note
 * @returns 변환된 Tick 정보
 */
export function getCachedMeasureToTicks(
  measureStart: number,
  measureDuration: number,
  timeSignature: [number, number],
  ppqn: number
): { startTick: number; durationTicks: number } {
  return timingConversions.measureToTicks(measureStart, measureDuration, timeSignature, ppqn);
}

/**
 * ticksToMeasure 호출
 * 
 * @param startTick - 시작 Tick 위치
 * @param durationTicks - Tick 단위 길이
 * @param timeSignature - 타임 시그니처 [beatsPerMeasure, beatUnit]
 * @param ppqn - Pulses Per Quarter Note
 * @returns 변환된 마디 정보
 */
export function getCachedTicksToMeasure(
  startTick: number,
  durationTicks: number,
  timeSignature: [number, number],
  ppqn: number
): { measureStart: number; measureDuration: number } {
  return timingConversions.ticksToMeasure(startTick, durationTicks, timeSignature, ppqn);
}

/**
 * ticksToSeconds 호출
 * 
 * @param startTick - 시작 Tick 위치
 * @param durationTicks - Tick 단위 길이
 * @param tempoMap - 템포 맵 (tick 오름차순 정렬)
 * @param timeSignature - 타임 시그니처 [beatsPerMeasure, beatUnit]
 * @param ppqn - PPQN
 * @returns 변환된 시간 정보
 */
export function getCachedTicksToSeconds(
  startTick: number,
  durationTicks: number,
  tempoMap: TempoEvent[],
  _timeSignature: [number, number],
  ppqn: number
): { startTime: number; duration: number } {
  // 박자표는 tick↔초 변환에 영향을 주지 않는다.
  const tempo = getCompiledTempoMap(tempoMap, ppqn);
  return {
    startTime: tempo.rangeToSeconds(0, startTick),
    duration: tempo.rangeToSeconds(startTick, startTick + durationTicks),
  };
}

/**
 * secondsToTicks 호출
 * 
 * @param startTime - 시작 시간 (초)
 * @param duration - 길이 (초)
 * @param tempoMap - 템포 맵 (tick 오름차순 정렬)
 * @param timeSignature - 타임 시그니처 [beatsPerMeasure, beatUnit]
 * @param ppqn - PPQN
 * @returns 변환된 Tick 정보
 */
export function getCachedSecondsToTicks(
  startTime: number,
  duration: number,
  tempoMap: TempoEvent[],
  _timeSignature: [number, number],
  ppqn: number
): { startTick: number; durationTicks: number } {
  return getCompiledTempoMap(tempoMap, ppqn).secondsRangeToTicks(startTime, duration);
}

/**
 * 컴파일한 템포맵을 버립니다.
 * BPM, 타임 시그니처, PPQN 변경 시 호출됩니다.
 */
export function clearTimingCache(): void {
  compiledEntry = undefined;
}

/**
 * 캐시 통계 정보 (디버깅용). 변환 결과는 보관하지 않는다.
 */
export function getCacheStats(): {
  measureToTicks: number;
  ticksToMeasure: number;
  ticksToSeconds: number;
  secondsToTicks: number;
  total: number;
} {
  return { measureToTicks: 0, ticksToMeasure: 0, ticksToSeconds: 0, secondsToTicks: 0, total: 0 };
}
