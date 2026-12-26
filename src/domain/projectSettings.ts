import { AUDIO_BUFFER_CONSTANTS } from '../constants/ui';
import type { Project, ProjectSettings } from '../types/project';

export const isAudioBufferSize = (value: unknown): value is number =>
  (AUDIO_BUFFER_CONSTANTS.BUFFER_SIZES as readonly unknown[]).includes(value);

/** 파일에서 온 `settings`는 객체가 아닐 수도 있습니다. */
export const readSettings = (project: Project): ProjectSettings => {
  const settings: unknown = project.settings;
  return settings && typeof settings === 'object' && !Array.isArray(settings) ? settings as ProjectSettings : {};
};

/** 값이 없거나 선택지에 없으면 기본값입니다. */
export const readAudioBufferSize = (project: Project): number => {
  const size = readSettings(project).audioBufferSize;
  return isAudioBufferSize(size) ? size : AUDIO_BUFFER_CONSTANTS.DEFAULT_BUFFER_SIZE;
};

/** `AudioContext`에 넘기는 `latencyHint` (초) */
export const getLatencyHintSeconds = (bufferSize: number): number =>
  (bufferSize / AUDIO_BUFFER_CONSTANTS.SAMPLE_RATE) * AUDIO_BUFFER_CONSTANTS.PERIODS;
