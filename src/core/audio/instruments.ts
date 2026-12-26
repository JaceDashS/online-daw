import { AUDIO_TRACK_INSTRUMENT } from '../../domain/audio/audioClips';

/**
 * 악기 표입니다. 악기를 하나 더할 때는 여기에 항목 하나만 추가합니다.
 * ID는 프로젝트에 저장되고, 선택 상자는 `group`별로 묶어 표 순서대로 보여 줍니다.
 */

export type SynthPreset = {
  oscillators: { type?: OscillatorType; cents: number }[];
  /** 저역 통과 필터의 차단 주파수(Hz). `keyTrack`이 있으면 음높이만큼 더해집니다. */
  cutoff: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  /** 음량 보정 배수 */
  level?: number;
  /** 배음별 크기(1번째부터). 있으면 `oscillators`의 `type` 대신 이 파형을 씁니다. */
  harmonics?: readonly number[];
  /** 음높이와 무관하게 고정된 공명 대역. 음마다 배음 크기를 다시 계산합니다. */
  formants?: readonly { hz: number; width: number; gain: number }[];
  keyTrack?: number;
  /** 필터의 `Q`(dB) */
  q?: number;
  /** 차단 주파수가 `from`배에서 시작해 시정수 `tau`로 제 값에 다가갑니다. */
  filterEnvelope?: { from: number; tau: number };
  /** 건반을 누르고 있어도 시정수(초)만큼씩 `sustain`까지 줄어듭니다. `decay`는 쓰지 않습니다. */
  decayTau?: number;
  fm?: { ratio: number; index: number; endIndex: number; tau: number };
  vibrato?: { hz: number; cents: number; delay: number };
  /** `seconds`가 있으면 타현 소음, 없으면 음이 이어지는 동안의 숨소리입니다. */
  noise?: { gain: number; ratio: number; seconds?: number };
  /**
   * 건반을 뗄 때 음량 envelope을 직접 램프합니다. 먼저 만든 세 악기의 소리를 그대로 두기 위한 값이며,
   * 없으면 envelope 뒤의 별도 게인에서 끊김 없이 줄입니다.
   */
  releaseOnEnvelope?: boolean;
};

type InstrumentEntry = {
  id: string;
  label: string;
  group: string;
  /** 내보낼 때 쓰는 GM program(0부터). 타악기는 채널 10을 쓰므로 없습니다. */
  gmProgram?: number;
  /** 가져올 때 이 악기로 보는 GM program 범위(양 끝 포함) */
  gmImport: readonly (readonly [number, number])[];
} & ({ kind: 'sample' } | { kind: 'synth'; preset: SynthPreset });

const table = [
  { id: 'piano', label: 'Piano', group: 'Keys', kind: 'sample', gmProgram: 0, gmImport: [[0, 3]] },
  {
    id: 'electric-piano', label: 'Electric Piano', group: 'Keys', kind: 'synth', gmProgram: 4, gmImport: [[4, 5]],
    preset: {
      oscillators: [{ type: 'sine', cents: 0 }], cutoff: 3000, keyTrack: 6,
      attack: 0.004, decay: 0, sustain: 0, decayTau: 1.4, release: 0.12, level: 1.15,
      fm: { ratio: 1, index: 1.8, endIndex: 0.25, tau: 0.35 },
    },
  },
  {
    id: 'organ', label: 'Organ', group: 'Keys', kind: 'synth', gmProgram: 16, gmImport: [[16, 23]],
    preset: {
      oscillators: [{ cents: 0 }], harmonics: [1, 0.8, 0.6, 0.5, 0, 0.35, 0, 0.3, 0, 0, 0, 0.2, 0, 0, 0, 0.18],
      cutoff: 7000, keyTrack: 4, attack: 0.008, decay: 0.02, sustain: 1, release: 0.05, level: 1,
      vibrato: { hz: 6.5, cents: 7, delay: 0 },
    },
  },
  {
    id: 'mallet', label: 'Mallet', group: 'Keys', kind: 'synth', gmProgram: 11, gmImport: [[8, 14], [47, 47], [112, 114]],
    preset: {
      oscillators: [{ type: 'sine', cents: 0 }], cutoff: 8000, keyTrack: 8,
      attack: 0.003, decay: 0, sustain: 0, decayTau: 0.7, release: 0.15, level: 1.15,
      fm: { ratio: 4, index: 1.3, endIndex: 0.08, tau: 0.12 },
    },
  },
  { id: 'drum', label: 'Drum', group: 'Percussion', kind: 'sample', gmImport: [] },
  {
    id: 'acoustic-guitar', label: 'Acoustic Guitar', group: 'Guitar and Pluck', kind: 'synth', gmProgram: 25,
    gmImport: [[24, 25]],
    preset: {
      oscillators: [{ cents: 0 }],
      harmonics: [1, 0.75, 0.55, 0.3, 0.05, 0.18, 0.17, 0.1, 0.03, 0.02, 0.07, 0.07, 0.04, 0.02],
      cutoff: 900, keyTrack: 3, filterEnvelope: { from: 3.5, tau: 0.18 },
      attack: 0.003, decay: 0, sustain: 0, decayTau: 0.8, release: 0.1, level: 1.1,
      noise: { gain: 0.5, ratio: 7, seconds: 0.025 },
    },
  },
  {
    id: 'electric-guitar', label: 'Electric Guitar', group: 'Guitar and Pluck', kind: 'synth', gmProgram: 27,
    gmImport: [[26, 31]],
    preset: {
      oscillators: [{ cents: -3 }, { cents: 3 }],
      harmonics: [0.45, 0.8, 1, 0.8, 0.4, 0.1, 0.25, 0.4, 0.3, 0.15, 0.05, 0.1],
      cutoff: 2400, keyTrack: 4, q: 4, filterEnvelope: { from: 1.8, tau: 0.3 },
      attack: 0.003, decay: 0, sustain: 0, decayTau: 2.2, release: 0.08, level: 1.2,
      noise: { gain: 0.15, ratio: 10, seconds: 0.012 },
    },
  },
  {
    id: 'pluck', label: 'Pluck', group: 'Guitar and Pluck', kind: 'synth', gmProgram: 46,
    gmImport: [[6, 7], [15, 15], [45, 46], [104, 108]],
    preset: {
      oscillators: [{ type: 'square', cents: 0 }, { type: 'sawtooth', cents: 1200 }],
      cutoff: 500, keyTrack: 2, q: 3, filterEnvelope: { from: 8, tau: 0.06 },
      attack: 0.003, decay: 0, sustain: 0, decayTau: 0.3, release: 0.08, level: 1.2,
    },
  },
  {
    id: 'bass', label: 'Bass', group: 'Bass', kind: 'synth', gmProgram: 33, gmImport: [[32, 37]],
    preset: {
      oscillators: [{ type: 'sawtooth', cents: 0 }, { type: 'square', cents: -1200 }],
      cutoff: 900, attack: 0.005, decay: 0.12, sustain: 0.7, release: 0.08, releaseOnEnvelope: true,
    },
  },
  {
    id: 'synth-bass', label: 'Synth Bass', group: 'Bass', kind: 'synth', gmProgram: 38, gmImport: [[38, 39]],
    preset: {
      oscillators: [{ type: 'square', cents: 0 }], cutoff: 150, keyTrack: 2.5, q: 10,
      filterEnvelope: { from: 7, tau: 0.09 },
      attack: 0.005, decay: 0.2, sustain: 0.65, release: 0.08, level: 0.7,
    },
  },
  {
    id: 'strings', label: 'Strings', group: 'Orchestra', kind: 'synth', gmProgram: 48,
    gmImport: [[40, 44], [48, 51], [110, 110]],
    preset: {
      oscillators: [{ cents: -11 }, { cents: 10 }],
      harmonics: [1, 0.55, 0.5, 0.42, 0.28, 0.12, 0.16, 0.14, 0.1, 0.08, 0.06, 0.05, 0.04, 0.035, 0.03, 0.025],
      cutoff: 3800, keyTrack: 3, attack: 0.12, decay: 0.2, sustain: 0.9, release: 0.25, level: 1,
      vibrato: { hz: 5.6, cents: 16, delay: 0.25 },
    },
  },
  {
    id: 'brass', label: 'Brass', group: 'Orchestra', kind: 'synth', gmProgram: 61, gmImport: [[55, 63]],
    preset: {
      // 3~5번째 배음이 가장 커서 톱니파보다 코에 걸린 금속성 음색이 됩니다.
      oscillators: [{ cents: 0 }],
      harmonics: [0.5, 0.7, 0.95, 1, 0.9, 0.72, 0.55, 0.42, 0.32, 0.24, 0.18, 0.13, 0.1, 0.07, 0.05, 0.04],
      cutoff: 900, keyTrack: 9, q: 2, filterEnvelope: { from: 0.25, tau: 0.04 },
      attack: 0.035, decay: 0.2, sustain: 0.8, release: 0.1, level: 1,
      vibrato: { hz: 5, cents: 8, delay: 0.35 },
    },
  },
  {
    id: 'woodwind', label: 'Woodwind', group: 'Orchestra', kind: 'synth', gmProgram: 73,
    gmImport: [[64, 79], [109, 109], [111, 111]],
    preset: {
      oscillators: [{ cents: 0 }], harmonics: [1, 0.22, 0.09, 0.03], cutoff: 3000, keyTrack: 4,
      attack: 0.06, decay: 0.1, sustain: 0.85, release: 0.1, level: 1,
      vibrato: { hz: 5, cents: 14, delay: 0.3 },
      noise: { gain: 0.25, ratio: 2 },
    },
  },
  {
    id: 'choir', label: 'Choir', group: 'Orchestra', kind: 'synth', gmProgram: 52, gmImport: [[52, 54]],
    preset: {
      oscillators: [{ cents: -9 }, { cents: 9 }],
      formants: [{ hz: 750, width: 150, gain: 1 }, { hz: 1150, width: 180, gain: 0.6 }, { hz: 2900, width: 300, gain: 0.25 }],
      cutoff: 5000, keyTrack: 2, attack: 0.18, decay: 0.2, sustain: 0.9, release: 0.3, level: 1,
      vibrato: { hz: 4.8, cents: 18, delay: 0.2 },
    },
  },
  {
    id: 'pad', label: 'Pad', group: 'Synth', kind: 'synth', gmProgram: 89, gmImport: [[88, 103]],
    preset: {
      oscillators: [{ type: 'sawtooth', cents: -7 }, { type: 'sawtooth', cents: 7 }],
      cutoff: 2200, attack: 0.25, decay: 0.15, sustain: 0.85, release: 0.5, releaseOnEnvelope: true,
    },
  },
  {
    id: 'lead', label: 'Lead', group: 'Synth', kind: 'synth', gmProgram: 80, gmImport: [[80, 87]],
    preset: {
      oscillators: [{ type: 'square', cents: 0 }],
      cutoff: 3500, attack: 0.005, decay: 0.08, sustain: 0.8, release: 0.12, releaseOnEnvelope: true,
    },
  },
] as const satisfies readonly InstrumentEntry[];

type Instrument = typeof table[number] & { gmProgram?: number };
export type SynthId = Extract<Instrument, { kind: 'synth' }>['id'];

export const INSTRUMENTS: readonly Instrument[] = table;

export const INSTRUMENT_GROUPS = [...new Set(table.map(({ group }) => group))]
  .map(label => ({ label, instruments: INSTRUMENTS.filter(instrument => instrument.group === label) }));

/** 모르는 ID를 소리 낼 때 쓰는 악기 */
const FALLBACK_INSTRUMENT = table[0];

export function getInstrument(id: string): Instrument | undefined {
  return INSTRUMENTS.find(instrument => instrument.id === id);
}

/**
 * 이 트랙의 노트를 실제로 소리 내는 악기입니다. 더 새로운 버전이 저장한 ID는 저장 값은 둔 채
 * 피아노로 소리 냅니다. 오디오 트랙이면 undefined입니다.
 */
export function resolveInstrument(id: string): Instrument | undefined {
  if (id === AUDIO_TRACK_INSTRUMENT) return undefined;
  return getInstrument(id) ?? FALLBACK_INSTRUMENT;
}

/** 가져온 GM program에 가장 가까운 악기의 ID입니다. 마땅한 것이 없으면 피아노입니다. */
export function instrumentForGmProgram(program: number): string {
  const match = INSTRUMENTS.find(({ gmImport }) => gmImport.some(([from, to]) => program >= from && program <= to));
  return (match ?? FALLBACK_INSTRUMENT).id;
}
