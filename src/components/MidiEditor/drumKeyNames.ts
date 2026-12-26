import { DRUM_SAMPLE_MAP } from '../../core/audio/AudioEngine';

// 이름은 건반 번호가 아니라 실제로 울리는 샘플에 붙인다. 대체 샘플을 쓰는 건반은 들리는 소리의 이름이 된다.
const SAMPLE_NAMES: Readonly<Record<string, string>> = {
  'AcousticBassDrum.ogg': 'Kick',
  'SideStick.ogg': 'Side Stick',
  'AcousticSnare.ogg': 'Snare',
  'HandClap.ogg': 'Clap',
  'ElectricSnare.ogg': 'Snare 2',
  'LowTom.ogg': 'Low Tom',
  'ClosedHiHat.ogg': 'Closed Hat',
  'PedalHiHat.ogg': 'Pedal Hat',
  'MidTom.ogg': 'Mid Tom',
  'OpenHi-Hat.ogg': 'Open Hat',
  'HighTom.ogg': 'High Tom',
  'CrashCymbal1.ogg': 'Crash',
  'RideCymbal1.ogg': 'Ride',
  'ChinaCymbal.ogg': 'China',
  'RideBell.ogg': 'Ride Bell',
  'Tambourine.ogg': 'Tambourine',
  'SplashCymbal.ogg': 'Splash',
  'Cowbell.ogg': 'Cowbell',
  'CrashCymbal2.ogg': 'Crash 2',
  'Vibraslap.ogg': 'Vibraslap',
  'RideCymbal2.ogg': 'Ride 2',
  'HighBongo.ogg': 'High Bongo',
  'LowBongo.ogg': 'Low Bongo',
  'MutedConga.ogg': 'Muted Conga',
  'HighConga.ogg': 'High Conga',
  'LowConga.ogg': 'Low Conga',
  'HighAgogo.ogg': 'High Agogo',
  'LowAgogo.ogg': 'Low Agogo',
  'Cabasa.ogg': 'Cabasa',
  'Maracas.ogg': 'Maracas',
  'ShortWhistle.ogg': 'Whistle',
  'LongWhistle.ogg': 'Long Whistle',
  'ShortGuiro.ogg': 'Guiro',
  'LongGuiro.ogg': 'Long Guiro',
  'Claves.ogg': 'Claves',
  'WoodBlock.ogg': 'Wood Block',
  'MutedTriangle.ogg': 'Muted Triangle',
  'OpenTriangle.ogg': 'Triangle',
};

/** 드럼 건반의 이름입니다. 샘플이 없어 소리가 나지 않는 건반은 null입니다. */
export function getDrumKeyName(note: number): string | null {
  const sample = DRUM_SAMPLE_MAP[note];
  return sample ? SAMPLE_NAMES[sample] ?? sample.replace(/\.\w+$/, '') : null;
}

export const DRUM_NOTES: readonly number[] = Object.keys(DRUM_SAMPLE_MAP).map(Number);
