/**
 * 소리를 곡에 놓습니다. 파일 가져오기와 녹음이 함께 씁니다.
 */
import { createAudioTrack, isAudioTrack, soundSeconds } from '../../domain/audio/audioClips';
import { MAX_TRACKS } from '../midi/importPlan';
import { newClipId } from '../../store/actions/audioClipActions';
import { addTracksByUser, editAudioClips } from '../../store/actions/userEdits';
import { groupPartHistory } from '../../store/history/partHistory';
import { findTrackById, getDocumentGeneration, getProject } from '../../store/projectState';
import type { AudioClip, Track } from '../../types/project';
import { showWarning } from '../../utils/toastStore';
import { AudioImportError, prepareSound, type PrepareOptions, type PreparedSound } from './importAudio';
import { addSound } from './soundStore';

export interface PlaceTarget {
  startTick: number;
  /** 오디오 트랙이면 그 트랙에 놓고, 아니면 새 트랙을 만듭니다. */
  trackId?: string | null;
}

export interface PlacedClip { clipId: string; trackId: string }

const trackLimit = `A project holds up to ${MAX_TRACKS} tracks.`;
const trackName = (name: string) => name.replace(/\.[^.]*$/, '').slice(0, 40) || 'Audio';
const audioTarget = (trackId: string | null | undefined): Track | undefined => {
  const track = trackId ? findTrackById(trackId) : undefined;
  return isAudioTrack(track) ? track : undefined;
};

type StoredSound = PreparedSound & { id: string };

async function store(sound: PreparedSound): Promise<StoredSound> {
  const id = await addSound(sound.data, {
    originalName: sound.originalName, extension: 'wav',
    sampleRate: sound.sampleRate, channels: sound.channels, frames: sound.frames,
  });
  return { ...sound, id };
}

/** 저장해 둔 소리들을 놓습니다. 여러 개여도 실행 취소 한 번입니다. */
function place(sounds: StoredSound[], target: PlaceTarget): PlacedClip[] {
  return groupPartHistory(() => sounds.flatMap((sound, index) => {
    const existing = index === 0 ? audioTarget(target.trackId) : undefined;
    if (!existing && getProject().tracks.length >= MAX_TRACKS) return [];
    const track = existing ?? createAudioTrack(trackName(sound.originalName));
    const clip: AudioClip = {
      id: newClipId(), trackId: track.id, soundId: sound.id, startTick: Math.max(0, Math.round(target.startTick)),
      offsetSeconds: 0, durationSeconds: soundSeconds(sound), gain: 1, fadeInSeconds: 0, fadeOutSeconds: 0,
    };
    if (existing) editAudioClips([{ before: null, after: clip }]);
    else addTracksByUser([track], [], [clip]);
    return [{ clipId: clip.id, trackId: track.id }];
  }));
}

/**
 * 녹음기가 넘긴 완성된 WAV를 곡에 놓습니다. 실행 취소 한 번입니다.
 * @throws {AudioImportError} WAV가 아니거나 새 트랙을 더 만들 수 없을 때
 */
export async function placeRecording(
  recording: PlaceTarget & { wav: Blob; name?: string },
): Promise<PlacedClip> {
  if (!audioTarget(recording.trackId) && getProject().tracks.length >= MAX_TRACKS) throw new AudioImportError(trackLimit);
  const sound = await prepareSound(recording.wav, recording.name ?? 'Recording.wav', {
    decode: () => Promise.reject(new Error('Recordings are WAV')),
    durationOf: async () => null,
  });
  return place([await store(sound)], recording)[0];
}

export interface ImportProgress {
  fileName: string;
  index: number;
  count: number;
  /** 지금 파일의 진행. 0에서 1 */
  fraction: number;
}

/**
 * 파일들을 가져옵니다. 파일마다 트랙 하나이고, 읽을 수 없는 파일은 알리고 건너뜁니다.
 * 취소하면 아무것도 놓지 않습니다.
 */
export async function importAudioFiles(
  files: readonly File[], target: PlaceTarget,
  options: Omit<PrepareOptions, 'onProgress'> & { onProgress?: (progress: ImportProgress) => void } = {},
): Promise<PlacedClip[]> {
  const startedIn = getDocumentGeneration();
  const room = MAX_TRACKS - getProject().tracks.length + (audioTarget(target.trackId) ? 1 : 0);
  if (files.length > room) {
    showWarning(room <= 0 ? trackLimit : `${trackLimit} Only the first ${room} of ${files.length} files are imported.`);
  }
  const accepted = files.slice(0, Math.max(0, room));
  const stored: StoredSound[] = [];
  for (const [index, file] of accepted.entries()) {
    const report = (fraction: number) =>
      options.onProgress?.({ fileName: file.name, index, count: accepted.length, fraction });
    report(0);
    try {
      const sound = await prepareSound(file, file.name, { ...options, onProgress: report });
      options.signal?.throwIfAborted();
      stored.push(await store(sound));
    } catch (error) {
      if (options.signal?.aborted) return [];
      console.warn('[AudioImport]', error);
      showWarning(error instanceof AudioImportError ? error.message : `${file.name} could not be imported.`, 10000);
    }
  }
  if (options.signal?.aborted || startedIn !== getDocumentGeneration()) return [];
  return place(stored, target);
}
