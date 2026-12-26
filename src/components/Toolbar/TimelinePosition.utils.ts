import { getCompiledTempoMap } from '../../domain/timing/timingCache';
import type { TempoEvent } from '../../types/project';

/** 재생 시간이 속한 마디 번호(1부터)를 템포맵을 따라 구합니다. */
export function getMeasureNumberAtTime(
  seconds: number,
  tempoMap: TempoEvent[],
  timeSignature: [number, number],
  ppqn: number,
): number {
  const tick = getCompiledTempoMap(tempoMap, ppqn).secondsToTick(seconds);
  const ticksPerMeasure = (timeSignature[0] * ppqn * 4) / timeSignature[1];
  // 마디 경계의 부동소수점 오차로 이전 마디가 표시되지 않게 한다.
  return Math.floor((tick + 1e-6) / ticksPerMeasure) + 1;
}

/** 재생 위치를 `분:초.백분초`로 표시합니다. 0보다 앞선 값은 0으로 봅니다. */
export function formatPlaybackTime(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const minutes = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const hundredths = Math.floor((safe % 1) * 100);
  return `${minutes}:${secs.toString().padStart(2, '0')}.${hundredths.toString().padStart(2, '0')}`;
}
