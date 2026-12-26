/**
 * 트랙의 슬라이더·악기와 MIDI 채널의 시작 설정(program, bank, CC7, CC10) 사이의 대응입니다.
 */
import { AUDIO_CONSTANTS } from '../../constants/ui';
import type { MidiProgramSetting, Track } from '../../types/project';

export const DEFAULT_CC7 = 100;
export const DEFAULT_CC10 = 64;

const isByte = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 127;
const clampByte = (value: number, fallback: number) =>
  Number.isFinite(value) ? Math.max(0, Math.min(127, Math.round(value))) : fallback;

// CC7 값은 페이더 위치와 같습니다. 0~127 전체가 왕복해도 그대로이고, 기본값 100은 0 dB입니다.
export const cc7ToVolume = (cc: number): number => cc / AUDIO_CONSTANTS.VOLUME_MAX;
export const volumeToCc7 = (volume: number): number => clampByte(volume * AUDIO_CONSTANTS.VOLUME_MAX, DEFAULT_CC7);
// CC10은 64가 중앙이라 왼쪽은 64칸, 오른쪽은 63칸입니다.
export const cc10ToPan = (cc: number): number => (cc - DEFAULT_CC10) / (cc < DEFAULT_CC10 ? 64 : 63);
export const panToCc10 = (pan: number): number => clampByte(DEFAULT_CC10 + pan * (pan < 0 ? 64 : 63), DEFAULT_CC10);

export interface ChannelSetup {
  program?: number;
  bankMsb?: number;
  bankLsb?: number;
  volume?: number;
  pan?: number;
}

function channelsOf<T extends { channel: number }>(value: unknown): T[] {
  return Array.isArray(value) ? value.filter(item => item && isByte(item.channel) && item.channel < 16) : [];
}

/** 사용자가 다른 악기를 고른 트랙이나 손상된 값은 비어 있는 것으로 봅니다. */
export function readMidiPrograms(track: Track): Map<number, MidiProgramSetting> {
  const stored = track.midiProgram;
  const result = new Map<number, MidiProgramSetting>();
  if (!stored || stored.instrument !== track.instrument) return result;
  for (const { channel, program, bankMsb, bankLsb } of channelsOf<MidiProgramSetting>(stored.channels)) {
    if (!isByte(program)) continue;
    result.set(channel, {
      channel, program,
      ...(isByte(bankMsb) && { bankMsb }),
      ...(isByte(bankLsb) && { bankLsb }),
    });
  }
  return result;
}

/**
 * 트랙이 한 채널에 내보낼 CC7과 CC10입니다. 채널마다 값이 달랐던 파일은
 * 슬라이더를 움직이기 전까지 채널별 원래 값을 씁니다.
 */
export function readChannelMix(track: Track, channel: number): { volume: number; pan: number } {
  const stored = track.midiMix;
  const original = channelsOf<{ channel: number; volume?: number; pan?: number }>(stored?.channels)
    .find(item => item.channel === channel);
  const volume = original && stored!.volume === track.volume && isByte(original.volume)
    ? original.volume : volumeToCc7(track.volume);
  const pan = original && stored!.pan === track.pan && isByte(original.pan) ? original.pan : panToCc10(track.pan);
  return { volume, pan };
}
