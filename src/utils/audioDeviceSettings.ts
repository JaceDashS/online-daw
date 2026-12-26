/**
 * 컴퓨터마다 다른 오디오 설정입니다. 곡에 넣지 않고 localStorage에 둡니다.
 * 빈 장치 ID는 시스템 기본 장치입니다.
 */
export interface AudioDeviceSettings {
  inputDeviceId: string;
  outputDeviceId: string;
  /** 자동 보정값에 더하는 수동 보정 (ms) */
  recordingOffsetMs: number;
  bufferHintShown: boolean;
}

export const AUDIO_DEVICE_SETTINGS_KEY = 'online-sequencer:audio-devices';
export const MAX_RECORDING_OFFSET_MS = 500;

const DEFAULTS: AudioDeviceSettings = {
  inputDeviceId: '',
  outputDeviceId: '',
  recordingOffsetMs: 0,
  bufferHintShown: false,
};

export function parseAudioDeviceSettings(raw: string | null): AudioDeviceSettings {
  let value: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object') value = parsed as Record<string, unknown>;
  } catch {
    // 깨진 저장값은 기본값으로 읽습니다.
  }
  const { inputDeviceId, outputDeviceId, recordingOffsetMs, bufferHintShown } = value;
  return {
    inputDeviceId: typeof inputDeviceId === 'string' ? inputDeviceId : DEFAULTS.inputDeviceId,
    outputDeviceId: typeof outputDeviceId === 'string' ? outputDeviceId : DEFAULTS.outputDeviceId,
    recordingOffsetMs: typeof recordingOffsetMs === 'number' && Math.abs(recordingOffsetMs) <= MAX_RECORDING_OFFSET_MS
      ? recordingOffsetMs : DEFAULTS.recordingOffsetMs,
    bufferHintShown: bufferHintShown === true,
  };
}

// 저장소를 쓸 수 없어도 이번 실행에서는 값이 남아야 합니다.
let cached: AudioDeviceSettings | null = null;

export function getAudioDeviceSettings(): AudioDeviceSettings {
  if (!cached) {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(AUDIO_DEVICE_SETTINGS_KEY);
    } catch {
      // 저장소 접근이 막힌 환경입니다.
    }
    cached = parseAudioDeviceSettings(raw);
  }
  return cached;
}

export function updateAudioDeviceSettings(changes: Partial<AudioDeviceSettings>): AudioDeviceSettings {
  cached = parseAudioDeviceSettings(JSON.stringify({ ...getAudioDeviceSettings(), ...changes }));
  try {
    localStorage.setItem(AUDIO_DEVICE_SETTINGS_KEY, JSON.stringify(cached));
  } catch {
    // 저장에 실패해도 메모리의 값은 씁니다.
  }
  return cached;
}
