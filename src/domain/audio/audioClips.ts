/**
 * オーディオクリップの計算です。화면, 저장소, Web Audio에 기대지 않습니다.
 */
import type { AudioClip, Project, ProjectAudioFile, TempoEvent, Track } from '../../types/project';
import { getCompiledTempoMap } from '../timing/timingCache';
import { getPpqn } from '../timing/timingUtils';

/** 오디오 트랙의 `instrument`입니다. `resolveInstrument`가 걸러서 노트를 내지 않습니다. */
export const AUDIO_TRACK_INSTRUMENT = 'audio';
/** 이보다 짧은 조각은 만들지 않습니다. */
export const MIN_CLIP_SECONDS = 0.01;
export const MAX_CLIP_GAIN = 4;
/** 자른 자리에서 딱 소리가 나지 않게 하는 길이 */
export const CUT_FADE_SECONDS = 0.003;

export const isAudioTrack = (track: Pick<Track, 'kind'> | null | undefined): boolean => track?.kind === 'audio';

export const soundSeconds = (sound: Pick<ProjectAudioFile, 'frames' | 'sampleRate'>): number =>
  sound.frames / sound.sampleRate;

type TimingSource = Pick<Project, 'timing'>;

const tempoOf = (project: TimingSource) =>
  getCompiledTempoMap((project.timing?.tempoMap ?? []) as TempoEvent[], getPpqn(project as Project));

export const clipStartSeconds = (project: TimingSource, clip: Pick<AudioClip, 'startTick'>): number =>
  tempoOf(project).tickToSeconds(clip.startTick);

export const secondsToClipTick = (project: TimingSource, seconds: number): number =>
  Math.max(0, Math.round(tempoOf(project).secondsToTick(Math.max(0, seconds))));

export const clipEndSeconds = (project: TimingSource, clip: AudioClip): number =>
  clipStartSeconds(project, clip) + clip.durationSeconds;

/** 조각의 끝이 놓이는 음악 위치입니다. 곡 길이와 겹침 계산에 씁니다. */
export const clipEndTick = (project: TimingSource, clip: AudioClip): number =>
  secondsToClipTick(project, clipEndSeconds(project, clip));

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const atLeastZero = (value: unknown): value is number => finite(value) && value >= 0;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** 두 페이드가 겹치지 않게 길이 안으로 줄입니다. */
export function fitFades(clip: AudioClip): AudioClip {
  const fadeIn = clamp(clip.fadeInSeconds, 0, clip.durationSeconds);
  const fadeOut = clamp(clip.fadeOutSeconds, 0, clip.durationSeconds - fadeIn);
  return fadeIn === clip.fadeInSeconds && fadeOut === clip.fadeOutSeconds
    ? clip : { ...clip, fadeInSeconds: fadeIn, fadeOutSeconds: fadeOut };
}

/** 소리 길이를 알면 조각이 그 밖으로 나가지 않게 합니다. */
export function fitToSound(clip: AudioClip, sound: ProjectAudioFile | undefined): AudioClip {
  if (!sound) return fitFades(clip);
  const total = soundSeconds(sound);
  const offset = clamp(clip.offsetSeconds, 0, Math.max(0, total - MIN_CLIP_SECONDS));
  const duration = clamp(clip.durationSeconds, Math.min(MIN_CLIP_SECONDS, total - offset), total - offset);
  return fitFades(offset === clip.offsetSeconds && duration === clip.durationSeconds
    ? clip : { ...clip, offsetSeconds: offset, durationSeconds: duration });
}

/** 형식이 맞으면 필드만 골라 돌려줍니다. 선택 값은 기본값으로 채웁니다. */
export function readAudioClip(value: unknown): AudioClip | null {
  const clip = value as Partial<AudioClip> | null;
  if (!clip || typeof clip !== 'object'
    || typeof clip.id !== 'string' || clip.id === ''
    || typeof clip.trackId !== 'string' || typeof clip.soundId !== 'string' || clip.soundId === ''
    || !atLeastZero(clip.startTick) || !atLeastZero(clip.offsetSeconds)
    || !finite(clip.durationSeconds) || clip.durationSeconds <= 0) return null;
  return fitFades({
    id: clip.id, trackId: clip.trackId, soundId: clip.soundId,
    startTick: Math.round(clip.startTick),
    offsetSeconds: clip.offsetSeconds, durationSeconds: clip.durationSeconds,
    gain: atLeastZero(clip.gain) ? Math.min(MAX_CLIP_GAIN, clip.gain) : 1,
    fadeInSeconds: atLeastZero(clip.fadeInSeconds) ? clip.fadeInSeconds : 0,
    fadeOutSeconds: atLeastZero(clip.fadeOutSeconds) ? clip.fadeOutSeconds : 0,
  });
}

/**
 * 곡을 열 때 읽을 수 없는 조각과 오디오 트랙에 없는 조각을 버립니다.
 * 소리 목록에 없는 ID는 남깁니다. 화면에 '없는 소리'로 보이고 조용합니다.
 */
export function repairAudioClips(
  value: unknown, tracks: readonly Track[], takenIds: Iterable<string> = [],
): { clips: AudioClip[]; dropped: number } {
  if (value === undefined || value === null) return { clips: [], dropped: 0 };
  if (!Array.isArray(value)) return { clips: [], dropped: 1 };
  const audioTracks = new Set(tracks.filter(isAudioTrack).map(track => track.id));
  const seen = new Set(takenIds);
  const clips: AudioClip[] = [];
  for (const entry of value) {
    const clip = readAudioClip(entry);
    if (!clip || !audioTracks.has(clip.trackId) || seen.has(clip.id)) continue;
    seen.add(clip.id);
    clips.push(clip);
  }
  return { clips, dropped: value.length - clips.length };
}

/**
 * 조각의 왼쪽 끝을 옮깁니다. 소리의 내용은 제자리에 남습니다.
 * `deltaSeconds`가 양수면 잘라내고 음수면 숨은 소리를 다시 드러냅니다.
 */
export function trimClipStart(project: TimingSource, clip: AudioClip, deltaSeconds: number): AudioClip {
  const start = clipStartSeconds(project, clip);
  const delta = clamp(deltaSeconds, -Math.min(clip.offsetSeconds, start), clip.durationSeconds - MIN_CLIP_SECONDS);
  const startTick = secondsToClipTick(project, start + delta);
  // 반올림한 tick 위치에 맞춰 오프셋을 옮겨야 소리가 제자리에 있습니다.
  const moved = clamp(clipStartSeconds(project, { startTick }) - start, -clip.offsetSeconds,
    clip.durationSeconds - MIN_CLIP_SECONDS);
  return fitFades({
    ...clip, startTick,
    offsetSeconds: clip.offsetSeconds + moved,
    durationSeconds: clip.durationSeconds - moved,
  });
}

export function trimClipEnd(clip: AudioClip, sound: ProjectAudioFile | undefined, durationSeconds: number): AudioClip {
  const max = sound ? soundSeconds(sound) - clip.offsetSeconds : clip.durationSeconds;
  return fitFades({ ...clip, durationSeconds: clamp(durationSeconds, Math.min(MIN_CLIP_SECONDS, max), max) });
}

/** 음악 위치에서 둘로 나눕니다. 조각 밖이거나 너무 가장자리면 null입니다. */
export function splitClip(
  project: TimingSource, clip: AudioClip, atTick: number, rightId: string,
): [AudioClip, AudioClip] | null {
  const tick = Math.round(atTick);
  const length = clipStartSeconds(project, { startTick: tick }) - clipStartSeconds(project, clip);
  if (length < MIN_CLIP_SECONDS || clip.durationSeconds - length < MIN_CLIP_SECONDS) return null;
  return [
    fitFades({ ...clip, durationSeconds: length, fadeOutSeconds: 0 }),
    fitFades({
      ...clip, id: rightId, startTick: tick,
      offsetSeconds: clip.offsetSeconds + length, durationSeconds: clip.durationSeconds - length, fadeInSeconds: 0,
    }),
  ];
}

/**
 * 조각 안의 시간 `at`(초)에 대한 음량 곡선입니다. 페이드와 자른 자리의 짧은 페이드를 함께 담습니다.
 * `cutSeconds`는 반복 끝처럼 조각보다 먼저 끊는 위치입니다.
 */
export function clipEnvelope(clip: AudioClip, cutSeconds = clip.durationSeconds): (at: number) => number {
  const end = Math.min(clip.durationSeconds, cutSeconds);
  return at => {
    let value = clip.gain;
    if (at < clip.fadeInSeconds) value *= Math.max(0, at) / clip.fadeInSeconds;
    const fromEnd = clip.durationSeconds - at;
    if (fromEnd < clip.fadeOutSeconds) value *= Math.max(0, fromEnd) / clip.fadeOutSeconds;
    if (clip.offsetSeconds > 0 && at < CUT_FADE_SECONDS) value *= Math.max(0, at) / CUT_FADE_SECONDS;
    const fromCut = end - at;
    if (fromCut < CUT_FADE_SECONDS) value *= Math.max(0, fromCut) / CUT_FADE_SECONDS;
    return value;
  };
}

/** 이어지는 조각으로 볼 때 허용하는 부동소수점 오차(초) */
const JOIN_TOLERANCE_SECONDS = 1e-6;

/**
 * 같은 트랙에서 같은 소리를 빈틈 없이 잇는 조각들을 하나로 봅니다. 재생만 쓰며 곡은 바꾸지 않습니다.
 * 나누기만 한 조각은 나누기 전과 샘플까지 같게 울려야 하므로, 자른 자리의 페이드를 넣지 않고
 * 위치도 한 번만 반올림합니다. 음량이 다르거나 경계에 사용자의 페이드가 있으면 잇지 않습니다.
 */
export function joinContinuousClips(project: TimingSource, clips: readonly AudioClip[]): AudioClip[] {
  const sorted = [...clips].sort((a, b) => a.startTick - b.startTick);
  /** 같은 것이 이어질 수 있는 조각끼리 묶은 끝 조각들 */
  const chains = new Map<string, Array<{ clip: AudioClip; end: number }>>();
  const joined: Array<{ clip: AudioClip; end: number }> = [];
  for (const clip of sorted) {
    const key = JSON.stringify([clip.trackId, clip.soundId, clip.gain]);
    const start = clipStartSeconds(project, clip);
    const tails = chains.get(key) ?? [];
    chains.set(key, tails);
    const before = clip.fadeInSeconds > 0 ? undefined : tails.find(({ clip: left, end }) => left.fadeOutSeconds === 0
      && Math.abs(end - start) < JOIN_TOLERANCE_SECONDS
      && Math.abs(left.offsetSeconds + left.durationSeconds - clip.offsetSeconds) < JOIN_TOLERANCE_SECONDS);
    if (before) {
      before.clip = {
        ...before.clip,
        durationSeconds: clip.offsetSeconds + clip.durationSeconds - before.clip.offsetSeconds,
        fadeOutSeconds: clip.fadeOutSeconds,
      };
      before.end = start + clip.durationSeconds;
    } else {
      const chain = { clip, end: start + clip.durationSeconds };
      tails.push(chain);
      joined.push(chain);
    }
  }
  return joined.map(chain => chain.clip);
}

export const createAudioTrack = (name: string): Track => ({
  id: `track-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
  name, kind: 'audio', instrument: AUDIO_TRACK_INSTRUMENT, volume: 100 / 120, pan: 0, effects: [],
  solo: false, mute: false, mutedBySolo: false,
});

/** 파트와 같은 방식으로 다룰 때의 tick 구간입니다. */
export const clipSpan = (project: TimingSource, clip: AudioClip): { startTick: number; durationTicks: number } =>
  ({ startTick: clip.startTick, durationTicks: clipEndTick(project, clip) - clip.startTick });

/** 화면, 저장, 실행 취소가 함께 쓰는 '이 값이 쓰는 소리' 모으기입니다. */
export function collectSoundIds(value: unknown, into: Set<string>): Set<string> {
  if (!value || typeof value !== 'object') return into;
  const record = value as Record<string, unknown>;
  if (typeof record.soundId === 'string') into.add(record.soundId);
  for (const key in record) {
    if (key !== 'notes' && key !== 'controlChanges') collectSoundIds(record[key], into);
  }
  return into;
}
