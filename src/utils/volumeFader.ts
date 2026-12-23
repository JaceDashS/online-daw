import { AUDIO_CONSTANTS } from '../constants/ui';

const { VOLUME_MIN, VOLUME_MAX, VOLUME_UNITY } = AUDIO_CONSTANTS;

/**
 * 저장된 볼륨을 페이더 위치로 바꿉니다.
 * 엔진이 1.0에서 자르므로, 그보다 큰 저장값도 맨 위에 표시합니다.
 */
export function volumeToFaderPosition(volume: number): number {
  return Math.max(VOLUME_MIN, Math.min(VOLUME_MAX, Math.round(volume * VOLUME_MAX)));
}

/** 페이더 위치를 저장할 볼륨(0.0~1.0)으로 바꿉니다. */
export function faderPositionToVolume(position: number): number {
  return position / VOLUME_MAX;
}

/** 실제로 들리는 크기를 데시벨로 표시합니다. */
export function formatVolumeDb(volume: number): string {
  if (volume <= 0) return '-∞ dB';

  const db = 20 * Math.log10((Math.min(volume, 1) * VOLUME_MAX) / VOLUME_UNITY);
  if (Math.abs(db) < 0.05) return '0.0 dB';
  return `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
}
