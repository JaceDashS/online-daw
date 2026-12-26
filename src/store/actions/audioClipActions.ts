/**
 * 오디오 조각의 원시 변경입니다. 히스토리를 남기지 않으므로 사용자의 편집은 userEdits를 거칩니다.
 */
import type { AudioClip, ProjectAudioFile } from '../../types/project';
import { isAudioTrack } from '../../domain/audio/audioClips';
import { isAudioFile } from '../../domain/sounds';
import { findTrackById, getProject } from '../projectState';
import { notifyAudioClipChange, notifyProjectChange } from '../projectEvents';

export const newClipId = () => `clip-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

export const getAudioClips = (): AudioClip[] => getProject().audioClips ?? [];
export const findAudioClip = (clipId: string): AudioClip | undefined => getAudioClips().find(clip => clip.id === clipId);
export const isOnAudioTrack = (trackId: string): boolean => isAudioTrack(findTrackById(trackId));

/** 같은 ID가 있으면 바꾸고 없으면 더합니다. 오디오 트랙이 아니면 아무것도 하지 않습니다. */
export function putAudioClip(clip: AudioClip): void {
  if (!isOnAudioTrack(clip.trackId)) return;
  const project = getProject();
  const clips = project.audioClips ?? [];
  const exists = clips.some(other => other.id === clip.id);
  project.audioClips = exists ? clips.map(other => other.id === clip.id ? { ...clip } : other) : [...clips, { ...clip }];
  notifyAudioClipChange({ type: exists ? 'update' : 'add', clip: { ...clip } });
  notifyProjectChange({ type: 'audioClip', clipId: clip.id });
}

export function dropAudioClip(clipId: string): void {
  if (!findAudioClip(clipId)) return;
  const project = getProject();
  const rest = getAudioClips().filter(clip => clip.id !== clipId);
  // 조각이 없는 곡의 파일은 이전과 같아야 합니다.
  if (rest.length) project.audioClips = rest;
  else delete project.audioClips;
  notifyAudioClipChange({ type: 'remove', clipId });
  notifyProjectChange({ type: 'audioClip', clipId });
}

/** 상대가 알려 준 소리의 정보를 목록에 넣습니다. 데이터는 아직 없을 수 있습니다. */
export function addSoundInfo(sound: unknown): void {
  if (!isAudioFile(sound)) return;
  const project = getProject();
  if (project.audioFiles?.some(entry => entry.id === sound.id)) return;
  const entry: ProjectAudioFile = {
    id: sound.id, file: sound.file, originalName: sound.originalName,
    sampleRate: sound.sampleRate, channels: sound.channels, frames: sound.frames, byteLength: sound.byteLength,
  };
  project.audioFiles = [...project.audioFiles ?? [], entry];
  notifyProjectChange({ type: 'sounds' });
}
