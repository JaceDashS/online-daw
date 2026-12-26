/**
 * 조각 끌기의 결과 계산입니다. React와 DOM에 기대지 않습니다.
 */
import {
  clipStartSeconds, fitFades, isAudioTrack, MAX_CLIP_GAIN, secondsToClipTick, trimClipEnd, trimClipStart,
} from '../../domain/audio/audioClips';
import type { AudioClip, Project } from '../../types/project';

export type ClipDragMode = 'move' | 'left' | 'right' | 'fadeIn' | 'fadeOut' | 'gain';

export const GAIN_MIN_DB = -30;
export const GAIN_MAX_DB = 20 * Math.log10(MAX_CLIP_GAIN);
export const gainToDb = (gain: number): number => gain <= 0 ? GAIN_MIN_DB : Math.max(GAIN_MIN_DB, 20 * Math.log10(gain));
export const dbToGain = (db: number): number =>
  db <= GAIN_MIN_DB ? 0 : Math.min(MAX_CLIP_GAIN, 10 ** (db / 20));

export interface ClipDrag {
  mode: ClipDragMode;
  /** 끌기 시작한 조각 */
  clipId: string;
  /** 함께 움직이는 조각들. 이동이 아니면 끌기 시작한 조각 하나다. */
  originals: AudioClip[];
  deltaSeconds: number;
  /** 화면에서 위로 끌면 양수인 dB 변화 */
  deltaDb: number;
  /** 포인터 아래의 트랙 */
  trackId: string | null;
  /** 초를 격자에 맞춥니다. 맞추지 않으면 그대로 돌려줍니다. */
  snap: (seconds: number) => number;
}

/** 끌고 있는 조각의 시작이 격자에 맞도록 함께 옮길 tick 수를 구합니다. 음수 위치로는 가지 않습니다. */
export function moveDelta(project: Project, drag: ClipDrag): number {
  const source = drag.originals.find(clip => clip.id === drag.clipId)!;
  const start = clipStartSeconds(project, source);
  const tick = drag.deltaSeconds === 0 ? source.startTick
    : secondsToClipTick(project, drag.snap(start + drag.deltaSeconds));
  const earliest = Math.min(...drag.originals.map(clip => clip.startTick));
  return Math.max(-earliest, tick - source.startTick);
}

/** 끌어 온 트랙까지의 오디오 트랙 수만큼 모두 옮깁니다. 악기 트랙 위에서는 트랙을 바꾸지 않습니다. */
function movedTracks(project: Project, drag: ClipDrag): (trackId: string) => string {
  const audio = project.tracks.filter(isAudioTrack).map(track => track.id);
  const source = drag.originals.find(clip => clip.id === drag.clipId)!;
  const to = drag.trackId ? audio.indexOf(drag.trackId) : -1;
  const shift = to < 0 ? 0 : to - audio.indexOf(source.trackId);
  return trackId => audio[Math.max(0, Math.min(audio.length - 1, audio.indexOf(trackId) + shift))] ?? trackId;
}

/** 끌기를 지금 놓았을 때의 조각들 */
export function draggedClips(project: Project, drag: ClipDrag): AudioClip[] {
  if (drag.mode === 'move') {
    const delta = moveDelta(project, drag);
    const track = movedTracks(project, drag);
    return drag.originals.map(clip => ({ ...clip, startTick: clip.startTick + delta, trackId: track(clip.trackId) }));
  }
  const clip = drag.originals[0];
  const sound = project.audioFiles?.find(entry => entry.id === clip.soundId);
  const start = clipStartSeconds(project, clip);
  switch (drag.mode) {
    case 'left':
      return [drag.deltaSeconds === 0 ? clip : trimClipStart(project, clip, drag.snap(start + drag.deltaSeconds) - start)];
    case 'right':
      return [drag.deltaSeconds === 0 ? clip
        : trimClipEnd(clip, sound, drag.snap(start + clip.durationSeconds + drag.deltaSeconds) - start)];
    case 'fadeIn':
      return [fitFades({ ...clip, fadeInSeconds: Math.min(
        clip.durationSeconds - clip.fadeOutSeconds, Math.max(0, clip.fadeInSeconds + drag.deltaSeconds)) })];
    case 'fadeOut':
      return [fitFades({ ...clip, fadeOutSeconds: Math.min(
        clip.durationSeconds - clip.fadeInSeconds, Math.max(0, clip.fadeOutSeconds - drag.deltaSeconds)) })];
    default:
      return [drag.deltaDb === 0 ? clip
        : { ...clip, gain: dbToGain(Math.min(GAIN_MAX_DB, gainToDb(clip.gain) + drag.deltaDb)) }];
  }
}
