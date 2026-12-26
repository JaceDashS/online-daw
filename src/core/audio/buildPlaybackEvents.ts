/**
 * Playback Event Builder
 * 
 * 순수 함수로 오디오 스케줄링 로직을 처리합니다.
 * 프로젝트 데이터를 받아서 재생 가능한 이벤트 배열을 반환합니다.
 * 
 * @remarks
 * - Phase 9.2: 오디오 스케줄링 로직을 순수 함수로 분리
 * - 전역 상태에 의존하지 않음
 * - 테스트 가능한 순수 함수
 */

import { getCompiledTempoMap } from '../../domain/timing/timingCache';
import { getPpqn } from '../../domain/timing/timingUtils';
import type { Project, MidiNote, MidiControlChange, MidiPitchBend, Track } from '../../types/project';
import { buildBendCurve, readPitchBends, type BendPoint } from '../../domain/pitchBend';
import { isPlayableInstrument } from './instruments';
import { clipNoteTicks } from '../../domain/timing/clipNoteTicks';

const SUSTAIN_CONTROLLER = 64; // CC64 = Sustain Pedal
/** 음이 끝난 뒤의 릴리스 동안에도 벤드를 따르게 하는 여유 (초) */
const BEND_TAIL_SECONDS = 1;

export function isTrackAudible(track: Track, hasSolo: boolean): boolean {
  return hasSolo ? track.solo : !track.mute && !track.mutedBySolo;
}

type SustainEvent = { tick: number; isOn: boolean; nextOff: number | null };

function getSustainKey(trackId: string, channel: number | undefined): string {
  return `${trackId}:${channel ?? 0}`;
}

export type NoteEvent = {
  note: MidiNote;
  startTime: number;
  duration: number;
  track: Track;
  /** 음 시작 기준 시각(초)의 음정 변화. 첫 항목은 시작할 때의 값입니다. */
  bend?: Array<{ offset: number; cents: number }>;
};

const PERF_LOG_THRESHOLD_MS = 8;
const PERF_LOG_THROTTLE_MS = 1000;
let lastPerfLogAt = 0;

function getPerfNow(): number {
  if (typeof performance !== 'undefined' && performance.now) {
    return performance.now();
  }
  return Date.now();
}

/**
 * 프로젝트 데이터로부터 재생 가능한 노트 이벤트 배열을 생성합니다.
 * 
 * @param project - 프로젝트 스냅샷
 * @returns 재생 가능한 노트 이벤트 배열 (시간순 정렬)
 */
export function buildPlaybackEvents(project: Project): NoteEvent[] {
  const startPerf = getPerfNow();
  const trackById = new Map(project.tracks.map((track) => [track.id, track]));
  const hasSolo = project.tracks.some(track => track.solo);
  const events: NoteEvent[] = [];
  let noteCount = 0;

  // 프로젝트에서 타이밍 정보 추출
  const ppqn = getPpqn(project);
  const tempo = getCompiledTempoMap(project.timing?.tempoMap ?? [], ppqn);

  // 서스테인은 같은 트랙과 MIDI 채널의 노트에만 적용한다.
  const sustainEventsByTrackChannel = new Map<string, SustainEvent[]>();
  for (const part of project.midiParts) {
    if (!part.controlChanges) {
      continue;
    }
    for (const cc of part.controlChanges) {
      if (cc.controller === SUSTAIN_CONTROLLER) {
        const absoluteTick = part.startTick + cc.tick;
        const isOn = cc.value >= 64; // CC64 >= 64 means sustain ON
        const key = getSustainKey(part.trackId, cc.channel);
        const sustainEvents = sustainEventsByTrackChannel.get(key) ?? [];
        sustainEvents.push({ tick: absoluteTick, isOn, nextOff: null });
        sustainEventsByTrackChannel.set(key, sustainEvents);
      }
    }
  }
  for (const sustainEvents of sustainEventsByTrackChannel.values()) {
    sustainEvents.sort((a, b) => a.tick - b.tick);
    let nextOff: number | null = null;
    for (let i = sustainEvents.length - 1; i >= 0; i--) {
      const event = sustainEvents[i];
      event.nextOff = nextOff;
      if (!event.isOn) nextOff = event.tick;
    }
  }

  const bendCurves = buildBendCurves(project);

  for (const part of project.midiParts) {
    const track = trackById.get(part.trackId);
    if (!track) {
      continue;
    }
    if (!isTrackAudible(track, hasSolo)) {
      continue;
    }
    if (!isPlayableInstrument(track.instrument)) {
      continue;
    }

    for (const note of part.notes) {
      noteCount += 1;
      // 노트의 상대 위치가 음수이거나 파트 범위 밖이면 재생하지 않음
      const clipped = clipNoteTicks(note.startTick, note.durationTicks, part.durationTicks);
      if (!clipped) continue;
      
      // 절대 위치 계산 (클리핑된 시작 위치 사용)
      const absoluteStartTick = part.startTick + clipped.startTick;
      const endTick = absoluteStartTick + clipped.durationTicks;
      if (endTick <= 0) continue;
      const pedal = sustainEventsByTrackChannel.get(getSustainKey(part.trackId, note.channel));
      const sustainedEndTick = pedal ? getSustainedEndTick(pedal, endTick) : endTick;
      const startTime = tempo.tickToSeconds(Math.max(0, absoluteStartTick));
      const actualDuration = tempo.tickToSeconds(sustainedEndTick) - startTime;
      if (actualDuration <= 0) {
        continue;
      }

      const curve = bendCurves.get(getSustainKey(part.trackId, note.channel));
      const bend = curve && getNoteBend(curve, Math.max(0, absoluteStartTick), startTime, actualDuration, tempo.tickToSeconds);
      events.push({ note, startTime, duration: actualDuration, track, ...(bend && { bend }) });
    }
  }

  events.sort((a, b) => a.startTime - b.startTime);
  const elapsedMs = getPerfNow() - startPerf;
  const now = getPerfNow();
  if (elapsedMs >= PERF_LOG_THRESHOLD_MS && now - lastPerfLogAt > PERF_LOG_THROTTLE_MS) {
    lastPerfLogAt = now;
    console.log('[perf] buildPlaybackEvents', {
      elapsedMs: Math.round(elapsedMs),
      tracks: project.tracks.length,
      parts: project.midiParts.length,
      notes: noteCount,
      events: events.length,
    });
  }
  return events;
}

/** 벤드는 서스테인처럼 같은 트랙과 MIDI 채널의 노트에만 적용한다. */
function buildBendCurves(project: Project): Map<string, BendPoint[]> {
  const sources = new Map<string, { bends: MidiPitchBend[]; controls: MidiControlChange[] }>();
  for (const part of project.midiParts) {
    for (const bend of readPitchBends(part)) {
      const key = getSustainKey(part.trackId, bend.channel);
      const source = sources.get(key) ?? { bends: [], controls: [] };
      source.bends.push({ ...bend, tick: part.startTick + bend.tick });
      sources.set(key, source);
    }
  }
  if (!sources.size) return new Map();
  for (const part of project.midiParts) {
    for (const cc of part.controlChanges ?? []) {
      sources.get(getSustainKey(part.trackId, cc.channel))?.controls.push({ ...cc, tick: part.startTick + cc.tick });
    }
  }
  return new Map([...sources].map(([key, { bends, controls }]) => [key, buildBendCurve(bends, controls)]));
}

/** 음이 울리는 동안 벤드가 없으면 undefined. */
function getNoteBend(
  curve: BendPoint[], startTick: number, startTime: number, duration: number, tickToSeconds: (tick: number) => number,
): NoteEvent['bend'] {
  let low = 0;
  let high = curve.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (curve[mid].tick <= startTick) low = mid + 1;
    else high = mid;
  }
  const bend = [{ offset: 0, cents: curve[low - 1]?.cents ?? 0 }];
  for (let i = low; i < curve.length; i++) {
    const offset = tickToSeconds(curve[i].tick) - startTime;
    if (offset > duration + BEND_TAIL_SECONDS) break;
    if (curve[i].cents !== bend[bend.length - 1].cents) bend.push({ offset, cents: curve[i].cents });
  }
  return bend.some(point => point.cents !== 0) ? bend : undefined;
}

/** Include all CC64 events at note-off before deciding whether to extend the voice. */
function getSustainedEndTick(events: SustainEvent[], endTick: number): number {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (events[mid].tick <= endTick) low = mid + 1;
    else high = mid;
  }
  const state = events[low - 1];
  return state?.isOn ? state.nextOff ?? endTick : endTick;
}
