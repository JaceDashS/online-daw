import type { MidiPart, Project } from '../types/project';
import { getPpqn, getTimeSignature } from './timing/timingUtils';
import { getCompiledTempoMap } from './timing/timingCache';

/**
 * 반복 재생과 부분 내보내기가 함께 쓰는 곡의 범위입니다. 끝은 포함하지 않습니다.
 *
 * 저장할 때는 마디 단위(`exportRangeMeasureStart/End`)를 쓰므로 템포나 박자가 바뀌어도 같은 마디에 남습니다.
 */
export interface SongRange {
  startTick: number;
  endTick: number;
}

export function getMeasureTicks(project: Project): number {
  const [beats, beatUnit] = getTimeSignature(project);
  return getPpqn(project) * 4 / beatUnit * beats;
}

export function readSongRange(project: Project): SongRange | null {
  const { exportRangeMeasureStart: start, exportRangeMeasureEnd: end } = project;
  if (!isValidMeasureRange(start, end)) return null;
  const measureTicks = getMeasureTicks(project);
  const range = { startTick: Math.round(start! * measureTicks), endTick: Math.round(end! * measureTicks) };
  return range.endTick > range.startTick ? range : null;
}

function isValidMeasureRange(start: unknown, end: unknown): boolean {
  return typeof start === 'number' && typeof end === 'number'
    && Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start;
}

/** 범위를 템포맵을 따르는 초로 바꿉니다. 재생 이벤트와 같은 변환을 쓰므로 경계의 음이 정확히 맞습니다. */
export function songRangeSeconds(project: Project, range: SongRange): { start: number; end: number } {
  const tempo = getCompiledTempoMap(project.timing?.tempoMap ?? [], getPpqn(project));
  return { start: tempo.tickToSeconds(range.startTick), end: tempo.tickToSeconds(range.endTick) };
}

/** 범위가 걸치는 첫 마디와 마지막 마디의 번호(1부터)입니다. */
export function songRangeBars(project: Project, range: SongRange): { first: number; last: number } {
  const measureTicks = getMeasureTicks(project);
  const first = Math.floor(range.startTick / measureTicks) + 1;
  return { first, last: Math.max(first, Math.ceil(range.endTick / measureTicks)) };
}

/** 주어진 파트들(오디오 조각은 tick 구간)을 마디 단위로 넓혀 감싸는 범위입니다. 없으면 첫 마디입니다. */
export function spanOfParts(project: Project, parts: Array<Pick<MidiPart, 'startTick' | 'durationTicks'>>, fromSongStart: boolean): SongRange {
  const measureTicks = getMeasureTicks(project);
  let start = fromSongStart || parts.length === 0 ? 0 : Infinity;
  let end = 0;
  for (const part of parts) {
    start = Math.min(start, part.startTick);
    end = Math.max(end, part.startTick + part.durationTicks);
  }
  const startTick = Math.floor(start / measureTicks) * measureTicks;
  const endTick = Math.max(Math.ceil(end / measureTicks) * measureTicks, startTick + measureTicks);
  return { startTick, endTick };
}

/**
 * 범위의 한쪽 끝을 옮깁니다. 범위가 없으면 옮긴 위치에서 한 마디를 새로 만들고,
 * 반대쪽 끝을 넘으면 `keepOtherEnd`(드래그)일 때는 그 앞에서 멈춥니다.
 */
export function moveRangeEdge(
  range: SongRange | null,
  edge: 'start' | 'end',
  tick: number,
  { measureTicks, minTicks, keepOtherEnd }: { measureTicks: number; minTicks: number; keepOtherEnd: boolean },
): SongRange {
  const at = Math.max(0, Math.round(tick));
  if (edge === 'start') {
    if (range && keepOtherEnd) return { startTick: Math.max(0, Math.min(at, range.endTick - minTicks)), endTick: range.endTick };
    if (range && at < range.endTick) return { startTick: at, endTick: range.endTick };
    return { startTick: at, endTick: at + measureTicks };
  }
  if (range && keepOtherEnd) return { startTick: range.startTick, endTick: Math.max(at, range.startTick + minTicks) };
  if (range && at > range.startTick) return { startTick: range.startTick, endTick: at };
  const startTick = Math.max(0, at - measureTicks);
  return { startTick, endTick: Math.max(at, startTick + minTicks) };
}

/**
 * 불러온 프로젝트의 범위를 정리합니다.
 *
 * 옛 파일의 `locatorStart`/`locatorEnd`(초)는 버립니다. 그 키가 있는 파일의 1~9 마디(0부터)는
 * 사용자가 고른 것이 아니라 옛 앱이 넣던 기본 범위이므로 함께 버립니다.
 */
export function normalizeLoadedRange(project: Project): void {
  const legacy = project as Project & { locatorStart?: unknown; locatorEnd?: unknown };
  const fromOldFile = 'locatorStart' in legacy || 'locatorEnd' in legacy;
  delete legacy.locatorStart;
  delete legacy.locatorEnd;
  const { exportRangeMeasureStart: start, exportRangeMeasureEnd: end } = project;
  if (start === undefined && end === undefined) return;
  const automatic = fromOldFile && Math.abs(Number(start) - 1) < 1e-6 && Math.abs(Number(end) - 9) < 1e-6;
  if (automatic || !isValidMeasureRange(start, end)) {
    project.exportRangeMeasureStart = null;
    project.exportRangeMeasureEnd = null;
  }
}
