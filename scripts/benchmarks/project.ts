import type { MidiPart, Project, Track } from '../../src/types/project';

export interface BenchProjectOptions {
  tracks: number;
  /** 전체 트랙을 합친 노트 수 */
  notes: number;
  seed?: number;
}

export const PPQN = 480;
export const SONG_BARS = 128;
export const BPM = 120;
export const SONG_SECONDS = SONG_BARS * 4 * 60 / BPM;
const PARTS_PER_TRACK = 4;
const PART_TICKS = SONG_BARS / PARTS_PER_TRACK * 4 * PPQN;
const NOTE_TICKS = PPQN / 2;

const INSTRUMENT_PITCHES: [string, number[]][] = [
  ['piano', [48, 52, 55, 60, 64, 67, 72]],
  ['drum', [36, 38, 42, 46, 49, 51]],
  ['bass', [36, 38, 40, 43, 45, 48]],
  ['pad', [55, 59, 62, 64, 67]],
  ['lead', [60, 62, 64, 67, 69, 72, 76]],
];

// 난수 생성기(mulberry32). 같은 시드는 언제나 같은 프로젝트를 만든다.
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** 곡 길이를 고정하고 노트를 균등하게 펼친다. 노트 수가 늘면 밀도가 높아진다. */
export function createBenchProject({ tracks, notes, seed = 1 }: BenchProjectOptions): Project {
  const next = random(seed);
  const songTicks = PART_TICKS * PARTS_PER_TRACK;
  const projectTracks: Track[] = [];
  const midiParts: MidiPart[] = [];

  for (let t = 0; t < tracks; t++) {
    const [instrument, pitches] = INSTRUMENT_PITCHES[t % INSTRUMENT_PITCHES.length];
    const id = `bench-track-${t}`;
    projectTracks.push({
      id, name: `Bench ${t}`, instrument, volume: 0.6, pan: 0, effects: [],
      solo: false, mute: false, mutedBySolo: false,
    });
    const parts: MidiPart[] = Array.from({ length: PARTS_PER_TRACK }, (_, p) => ({
      id: `bench-part-${t}-${p}`, trackId: id, startTick: p * PART_TICKS, durationTicks: PART_TICKS, notes: [],
    }));
    const count = Math.floor(notes / tracks) + (t < notes % tracks ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const tick = Math.floor((i + t / tracks) * songTicks / count);
      const part = Math.floor(tick / PART_TICKS);
      // 파트 끝에서 잘리면 늦게 시작한 음과 구별되지 않으므로 안쪽에 둔다.
      parts[part].notes.push({
        note: pitches[Math.floor(next() * pitches.length)],
        velocity: 60 + Math.floor(next() * 50),
        startTick: Math.min(tick - part * PART_TICKS, PART_TICKS - NOTE_TICKS),
        durationTicks: NOTE_TICKS,
      });
    }
    midiParts.push(...parts);
  }

  return {
    version: 2,
    timing: {
      ppqn: PPQN,
      tempoMap: [{ tick: 0, mpqn: 60_000_000 / BPM }],
      timeSigMap: [{ tick: 0, num: 4, den: 4 }],
    },
    tracks: projectTracks,
    midiParts,
    // 사람에게는 거의 들리지 않으면서 브라우저는 소리가 나는 탭으로 보는 음량이다.
    masterVolume: 0.02,
  };
}

/** 샘플 악기 노트의 시작 시각(초). 재생에서 빠진 음을 세는 기준이다. */
export function sampledOnsets(project: Project): number[] {
  const sampled = new Set(project.tracks
    .filter((track) => track.instrument === 'piano' || track.instrument === 'drum')
    .map((track) => track.id));
  return project.midiParts.filter((part) => sampled.has(part.trackId))
    .flatMap((part) => part.notes.map((note) => (part.startTick + note.startTick) / PPQN * 60 / BPM))
    .sort((a, b) => a - b);
}
