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
import type { Project, MidiNote, Track } from '../../types/project';
import { isPlayableInstrument } from './instruments';
import { clipNoteTicks } from '../../domain/timing/clipNoteTicks';

const SUSTAIN_CONTROLLER = 64; // CC64 = Sustain Pedal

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

      events.push({ note, startTime, duration: actualDuration, track });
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
