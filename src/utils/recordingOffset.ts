import { getAudioDeviceSettings } from './audioDeviceSettings';

export interface RecordingLatencies {
  outputLatency?: number | null;
  baseLatency?: number | null;
  /** `MediaStreamTrack.getSettings().latency` */
  inputLatency?: number | null;
}

const seconds = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

/**
 * 보고된 지연으로 정하는 자동 보정값 (ms). 연주자는 늦게 들리는 소리에 맞추고 그 연주는 입력 지연만큼 늦게 들어옵니다.
 * Chromium의 `outputLatency`는 `baseLatency` 구간을 포함해 측정되므로, `baseLatency`는 앞의 값이 없을 때만 씁니다.
 */
export function getAutomaticRecordingOffsetMs({ outputLatency, baseLatency, inputLatency }: RecordingLatencies): number {
  const output = seconds(outputLatency) ?? seconds(baseLatency) ?? 0;
  return Math.round((output + (seconds(inputLatency) ?? 0)) * 1000);
}

/** 녹음한 소리를 앞으로 당길 시간 (초). 음수면 뒤로 밉니다. */
export function getRecordingOffsetSeconds(
  latencies: RecordingLatencies,
  manualMs: number = getAudioDeviceSettings().recordingOffsetMs,
): number {
  return (getAutomaticRecordingOffsetMs(latencies) + manualMs) / 1000;
}
