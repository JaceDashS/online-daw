/**
 * 브라우저에서 실행하는 모듈입니다. 실제 `AudioEngine`을 `OfflineAudioContext`에 연결해
 * 악기 소리를 렌더링하고 분석합니다. `instrument-sound.spec.ts`가 Vite를 거쳐 불러옵니다.
 */
// The app loads the engine singleton first; importing AudioEngine directly hits an import cycle.
import '../../src/core/audio/playbackAudioEngine';
import { AudioEngine } from '../../src/core/audio/AudioEngine';
import { INSTRUMENTS, type SynthId } from '../../src/core/audio/instruments';
import { startSynthVoice } from '../../src/core/audio/synthVoice';

const RATE = 48000;
const TRACK_VOLUME = 100 / 120;

export const SYNTH_IDS = INSTRUMENTS.filter(item => item.kind === 'synth').map(item => item.id as SynthId);

type Note = {
  midi: number;
  velocity?: number;
  start: number;
  duration: number;
  /** 노트 중간에서 재생을 시작할 때 이미 지나간 시간 */
  elapsed?: number;
  bendCents?: number;
};

type Plan = {
  notes?: Note[];
  /** 건반으로 누르는 음. 0초에 시작합니다. */
  live?: number;
  /** 미리듣기로 누르는 음. 0초에 시작합니다. */
  preview?: number;
  events?: { at: number; type: 'release' | 'stop' | 'stopPreview' }[];
  loopEnd?: number;
};

async function render(instrument: string, seconds: number, plan: Plan): Promise<Float32Array> {
  const context = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
  const view = window as unknown as { AudioContext: unknown };
  const original = view.AudioContext;
  view.AudioContext = function () { return context; };
  const engine = new AudioEngine();
  try {
    await engine.ensureReady();
  } finally {
    view.AudioContext = original;
  }
  if (instrument === 'piano' || instrument === 'drum') await engine.prepareInstrument(instrument);
  for (const note of plan.notes ?? []) {
    const elapsed = note.elapsed ?? 0;
    engine.scheduleNote({
      midi: note.midi, velocity: note.velocity ?? 100, instrument,
      startTime: 0, duration: note.duration, playbackTime: elapsed, audioStartTime: note.start - elapsed,
      trackId: 'track', trackVolume: TRACK_VOLUME, trackPan: 0,
      ...(note.bendCents !== undefined && { bend: [{ offset: 0, cents: note.bendCents }] }),
    });
  }
  const live = plan.live === undefined ? null : engine.playLiveNote({
    midi: plan.live, velocity: 100, instrument, trackId: 'track', trackVolume: TRACK_VOLUME, trackPan: 0,
  });
  if (plan.loopEnd !== undefined) engine.releaseAt(plan.loopEnd);
  if (plan.preview !== undefined) await engine.previewNote(plan.preview, 100, instrument);
  for (const event of plan.events ?? []) {
    void context.suspend(event.at).then(() => {
      if (event.type === 'release') live?.release();
      else if (event.type === 'stop') engine.stopAll();
      else engine.stopPreview(plan.preview!);
      void context.resume();
    });
  }
  return (await context.startRendering()).getChannelData(0);
}

const slice = (data: Float32Array, from: number, to: number) =>
  data.subarray(Math.max(0, Math.round(from * RATE)), Math.min(data.length, Math.round(to * RATE)));
const peak = (data: Float32Array) => data.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
const rms = (data: Float32Array) => Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
const db = (value: number) => 20 * Math.log10(Math.max(value, 1e-9));
const maxStep = (data: Float32Array) => {
  let max = 0;
  for (let index = 1; index < data.length; index += 1) max = Math.max(max, Math.abs(data[index] - data[index - 1]));
  return max;
};

/** YIN 방식의 기본 주파수 추정입니다. 기대값의 1/4배부터 4배 주기까지 찾습니다. */
function fundamental(samples: Float32Array, expected: number): number {
  // 높은 음은 한 주기가 열 표본 남짓이라, 네 배로 보간해야 주기를 옥타브 착오 없이 찾습니다.
  const factor = expected > 1000 ? 4 : 1;
  const data = factor === 1 ? samples : upsample(samples.subarray(0, 12000), factor);
  const rate = RATE * factor;
  // 낮은 음은 여러 주기를 봐야 맥놀이에 흔들리지 않습니다.
  const size = Math.max(8192, Math.ceil((12 * rate) / expected));
  const low = Math.max(2, Math.floor(rate / expected / 4));
  const high = Math.ceil((rate / expected) * 4);
  const normalized = new Float64Array(high + 2).fill(1);
  let total = 0;
  for (let lag = 1; lag <= high + 1; lag += 1) {
    let sum = 0;
    for (let index = 0; index < size && index + lag < data.length; index += 1) {
      const difference = data[index] - data[index + lag];
      sum += difference * difference;
    }
    total += sum;
    normalized[lag] = total ? (sum * lag) / total : 1;
  }
  let best = low;
  for (let lag = low; lag <= high; lag += 1) if (normalized[lag] < normalized[best]) best = lag;
  // 배음의 맥놀이가 있으면 몇 주기 뒤가 조금 더 낮을 수 있어, 최솟값에 가까운 첫 골을 씁니다.
  const threshold = normalized[best] + 0.15;
  for (let lag = low + 1; lag < best; lag += 1) {
    if (normalized[lag] < threshold && normalized[lag] <= normalized[lag - 1] && normalized[lag] <= normalized[lag + 1]) {
      best = lag;
      break;
    }
  }
  const [a, b, c] = [normalized[best - 1], normalized[best], normalized[best + 1]];
  const shift = (a - 2 * b + c) === 0 ? 0 : (a - c) / (2 * (a - 2 * b + c));
  return rate / (best + shift);
}

/** Catmull-Rom 보간 */
function upsample(data: Float32Array, factor: number): Float32Array {
  const out = new Float32Array((data.length - 3) * factor);
  for (let index = 0; index < out.length; index += 1) {
    const at = Math.floor(index / factor) + 1;
    const t = (index % factor) / factor;
    const [a, b, c, d] = [data[at - 1], data[at], data[at + 1], data[at + 2]];
    out[index] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  }
  return out;
}

const hertz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** 기대 음높이에서 벗어난 cent. 벤드는 기대 음에 더합니다. */
export async function pitchErrors(instrument: string, midis: number[], bendCents?: number): Promise<number[]> {
  const errors: number[] = [];
  for (const midi of midis) {
    const seconds = hertz(midi) < 60 ? 1.6 : 0.6;
    const data = await render(instrument, seconds, { notes: [{ midi, start: 0, duration: seconds - 0.1, bendCents }] });
    const expected = hertz(midi) * 2 ** ((bendCents ?? 0) / 1200);
    errors.push(1200 * Math.log2(fundamental(slice(data, 0.04, seconds), expected) / expected));
  }
  return errors;
}

/**
 * 기본음 부분음의 위치(cent)입니다. 비브라토와 포먼트가 겹친 아주 낮은 음은 주기 추정이 흔들려서,
 * 기대 주파수 ±300 cent에서 가장 센 성분을 3초 구간의 DFT로 찾습니다.
 */
export async function fundamentalPartialError(instrument: string, midi: number): Promise<number> {
  const data = slice(await render(instrument, 3.2, { notes: [{ midi, start: 0, duration: 3 }] }), 0, 3);
  const expected = hertz(midi);
  let best = { cents: 0, power: 0 };
  for (let cents = -300; cents <= 300; cents += 2) {
    const step = (2 * Math.PI * expected * 2 ** (cents / 1200)) / RATE;
    let real = 0;
    let imag = 0;
    for (let index = 0; index < data.length; index += 1) {
      const value = data[index] * (0.5 - 0.5 * Math.cos((2 * Math.PI * index) / data.length));
      real += value * Math.cos(step * index);
      imag += value * Math.sin(step * index);
    }
    if (real * real + imag * imag > best.power) best = { cents, power: real * real + imag * imag };
  }
  return best.cents;
}

/** ITU-R BS.1770의 K 가중과 gate를 적용한 integrated loudness입니다(48 kHz 계수). */
function loudness(data: Float32Array): number {
  const filter = (input: ArrayLike<number>, b: number[], a: number[]) => {
    const out = new Float64Array(input.length);
    for (let index = 0; index < input.length; index += 1) {
      out[index] = b[0] * input[index] + b[1] * (input[index - 1] ?? 0) + b[2] * (input[index - 2] ?? 0)
        - a[1] * (out[index - 1] ?? 0) - a[2] * (out[index - 2] ?? 0);
    }
    return out;
  };
  const weighted = filter(filter(data,
    [1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585]),
  [1, -2, 1], [1, -1.99004745483398, 0.99007225036621]);
  const block = 0.4 * RATE;
  const powers: number[] = [];
  for (let from = 0; from + block <= weighted.length; from += 0.1 * RATE) {
    let sum = 0;
    for (let index = from; index < from + block; index += 1) sum += weighted[index] ** 2;
    powers.push(sum / block);
  }
  const level = (power: number) => -0.691 + 10 * Math.log10(power);
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const audible = powers.filter(power => level(power) > -70);
  return level(mean(audible.filter(power => level(power) > level(mean(audible)) - 10)));
}

/** 1초 음의 loudness(LUFS)와 최대 진폭(dBFS) */
export async function levels(instrument: string, midi: number): Promise<{ lufs: number; peakDb: number }> {
  const data = await render(instrument, 1.5, { notes: [{ midi, start: 0, duration: 1 }] });
  return { lufs: loudness(data), peakDb: db(peak(data)) };
}

export async function chordPeak(instrument: string, velocity: number): Promise<number> {
  const notes = [48, 52, 55, 60, 64, 67].map(midi => ({ midi, velocity, start: 0.01, duration: 1.2 }));
  return peak(await render(instrument, 1.8, { notes }));
}

/**
 * 시작, 릴리스, 중단 자리의 표본 차이입니다. `ratio`는 끊지 않고 계속 울린 같은 음의 같은 구간과 비교한
 * 최대 표본 차이의 비율이며, 1 안팎이면 파형 자체의 기울기를 넘는 도약이 없다는 뜻입니다.
 */
export async function edges(instrument: string, midi: number) {
  const ratio = (data: Float32Array, held: Float32Array, at: number) =>
    maxStep(slice(data, at - 0.001, at + 0.56)) / Math.max(maxStep(slice(held, at - 0.08, at + 0.56)), 0.002);
  const tail = async (plan: Plan, held: Plan, at: number) => {
    const data = await render(instrument, 1.6, plan);
    return { ratio: ratio(data, await render(instrument, 1.6, held), at), after: peak(slice(data, at + 0.56, 1.6)) };
  };
  const sustained = await render(instrument, 1.6, { notes: [{ midi, start: 0.1, duration: 1.4 }] });
  const scheduled = await render(instrument, 1.6, { notes: [{ midi, start: 0.1, duration: 0.6 }] });
  const short = await render(instrument, 1, { notes: [{ midi, start: 0.1, duration: 0.002 }] });
  const middle = await render(instrument, 1, { notes: [{ midi, start: 0.1, duration: 2, elapsed: 0.7 }] });
  const onset = (data: Float32Array) => ({
    before: peak(slice(data, 0, 0.1)),
    first: peak(slice(data, 0.1, 0.1 + 4 / RATE)),
    step: maxStep(slice(data, 0.1, 0.1005)),
  });
  return {
    onsets: [onset(scheduled), onset(short), onset(middle)],
    end: { ratio: ratio(scheduled, sustained, 0.7), after: peak(slice(scheduled, 1.26, 1.6)) },
    shortAfter: peak(slice(short, 0.65, 1)),
    release: await tail({ live: midi, events: [{ at: 0.5, type: 'release' }] }, { live: midi }, 0.5),
    stop: await tail({ live: midi, events: [{ at: 0.5, type: 'stop' }] }, { live: midi }, 0.5),
    loopEnd: await tail(
      { notes: [{ midi, start: 0, duration: 1.2 }], loopEnd: 0.5 }, { notes: [{ midi, start: 0, duration: 1.2 }] }, 0.5),
    middleRms: rms(slice(middle, 0.15, 0.4)),
    startRms: rms(slice(scheduled, 0.15, 0.4)),
  };
}

/** `context.suspend`는 렌더 단위(128 표본)의 다음 경계에서 멈춥니다. */
const quantized = (at: number) => Math.ceil((at * RATE) / 128) * 128 / RATE;

/**
 * 건반이나 미리듣기를 `at`에 뗀 결과를 떼지 않은 소리와 비교합니다.
 * `step`은 뗀 뒤 0.5 ms 안에 사라진 진폭의 비율입니다. 가장 짧은 릴리스(10 ms)도 이 사이에는 5%만 줄어듭니다.
 * `ratio`는 최대 표본 차이의 비율입니다.
 */
export async function releaseEdge(instrument: string, midi: number, path: 'live' | 'preview', at: number) {
  const plan: Plan = path === 'live' ? { live: midi } : { preview: midi };
  const held = await render(instrument, 1.6, plan);
  const cut = await render(instrument, 1.6, {
    ...plan, events: [{ at, type: path === 'live' ? 'release' : 'stopPreview' }],
  });
  const from = quantized(at);
  const lost = held.map((value, index) => value - cut[index]);
  return {
    step: peak(slice(lost, from, from + 0.0005)) / Math.max(peak(slice(held, from - 0.005, from + 0.005)), 1e-9),
    ratio: maxStep(slice(cut, from - 0.001, from + 0.56)) / Math.max(maxStep(slice(held, from - 0.08, from + 0.56)), 0.002),
    after: peak(slice(cut, from + 0.56, 1.6)),
  };
}

/** 릴리스 중에 한 번 더 끊었을 때, 한 번만 끊은 소리보다 커진 최대 진폭입니다. */
export async function secondFade(instrument: string, midi: number, path: 'live' | 'preview', again: 'same' | 'stop') {
  const plan: Plan = path === 'live' ? { live: midi } : { preview: midi };
  const type = path === 'live' ? 'release' as const : 'stopPreview' as const;
  const once = await render(instrument, 1, { ...plan, events: [{ at: 0.3, type }] });
  const twice = await render(instrument, 1, {
    ...plan, events: [{ at: 0.3, type }, { at: 0.305, type: again === 'same' ? type : 'stop' }],
  });
  return twice.reduce((max, value, index) => Math.max(max, Math.abs(value) - Math.abs(once[index])), 0);
}

/** 건반을 누른 채로 둔 음이 처음보다 얼마나 작아졌는지(dB) */
export async function heldDecay(instrument: string): Promise<number> {
  const data = await render(instrument, 3.2, { live: 60 });
  return db(rms(slice(data, 2.8, 3.1))) - db(rms(slice(data, 0.1, 0.4)));
}

function powerSpectrum(data: Float32Array): Float64Array {
  const size = 8192;
  const power = new Float64Array(size / 2);
  for (let from = 0; from + size <= data.length; from += size / 2) {
    const real = new Float64Array(size);
    const imag = new Float64Array(size);
    for (let index = 0; index < size; index += 1) {
      real[index] = data[from + index] * (0.5 - 0.5 * Math.cos((2 * Math.PI * index) / size));
    }
    for (let index = 1, swap = 0; index < size; index += 1) {
      let bit = size >> 1;
      for (; swap & bit; bit >>= 1) swap ^= bit;
      swap ^= bit;
      if (index < swap) [real[index], real[swap]] = [real[swap], real[index]];
    }
    for (let length = 2; length <= size; length <<= 1) {
      for (let start = 0; start < size; start += length) {
        for (let index = 0; index < length / 2; index += 1) {
          const angle = (-2 * Math.PI * index) / length;
          const a = start + index;
          const b = a + length / 2;
          const re = real[b] * Math.cos(angle) - imag[b] * Math.sin(angle);
          const im = real[b] * Math.sin(angle) + imag[b] * Math.cos(angle);
          real[b] = real[a] - re;
          imag[b] = imag[a] - im;
          real[a] += re;
          imag[a] += im;
        }
      }
    }
    for (let index = 0; index < size / 2; index += 1) power[index] += real[index] ** 2 + imag[index] ** 2;
  }
  return power;
}

/** 1/3 옥타브 대역의 상대 크기(dB). 전체 에너지를 0 dB로 맞춥니다. */
async function bands(instrument: string): Promise<number[]> {
  const power = powerSpectrum(slice(await render(instrument, 1.2, { notes: [{ midi: 60, start: 0, duration: 1 }] }), 0, 1.2));
  const total = power.reduce((sum, value) => sum + value, 0);
  return Array.from({ length: 25 }, (_, band) => {
    const low = 63 * 2 ** (band / 3);
    let sum = 0;
    for (let bin = Math.floor((low * 8192) / RATE); bin < Math.floor((low * 2 ** (1 / 3) * 8192) / RATE); bin += 1) {
      sum += power[bin];
    }
    return Math.max(-60, 10 * Math.log10(sum / total + 1e-12));
  });
}

/** 가장 비슷한 두 악기부터 순서대로, 대역별 차이의 평균(dB) */
export async function spectralDistances(): Promise<[string, string, number][]> {
  const all: [string, number[]][] = [];
  for (const id of SYNTH_IDS) all.push([id, await bands(id)]);
  const pairs: [string, string, number][] = [];
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) {
      const differences = all[i][1]
        .map((value, band) => [value, all[j][1][band]])
        .filter(([a, b]) => Math.max(a, b) > -50)
        .map(([a, b]) => Math.abs(a - b));
      pairs.push([all[i][0], all[j][0], differences.reduce((sum, value) => sum + value, 0) / differences.length]);
    }
  }
  return pairs.sort((a, b) => a[2] - b[2]);
}

/** 동시에 울리는 64음을 4초 렌더링하는 시간과 음 하나의 노드 수입니다. */
export async function cost(instrument: SynthId, runs: number) {
  const counts: Record<string, number> = {};
  const counted = new OfflineAudioContext(1, RATE, RATE);
  for (const name of ['createOscillator', 'createGain', 'createBiquadFilter', 'createBufferSource'] as const) {
    const create = counted[name].bind(counted) as () => AudioNode;
    Object.assign(counted, { [name]: () => { counts[name.slice(6)] = (counts[name.slice(6)] ?? 0) + 1; return create(); } });
  }
  startSynthVoice(counted, counted.destination, instrument, 60, 0.8, 0, 1);

  const times: number[] = [];
  for (let run = 0; run < runs; run += 1) {
    const context = new OfflineAudioContext(1, 4 * RATE, RATE);
    for (let voice = 0; voice < 64; voice += 1) {
      startSynthVoice(context, context.destination, instrument, 36 + voice, 0.8, 0, 3.4);
    }
    const from = performance.now();
    await context.startRendering();
    times.push(performance.now() - from);
  }
  times.sort((a, b) => a - b);
  return { milliseconds: times[Math.floor(times.length / 2)], nodes: counts };
}

/** 같은 프레이즈를 16비트 모노 WAV로 만들어 base64로 돌려줍니다. */
export async function phrase(instrument: string): Promise<string> {
  const low = instrument === 'bass' || instrument === 'synth-bass' ? -24 : 0;
  const notes: Note[] = [
    ...[60, 64, 67, 72, 71, 67].map((midi, index) => ({ midi: midi + low, start: 0.05 + index * 0.35, duration: 0.33 })),
    { midi: 74 + low, start: 2.15, duration: 0.7 },
    ...[60, 64, 67].map(midi => ({ midi: midi + low, start: 3, duration: 1.5 })),
  ];
  const data = await render(instrument, 5.5, { notes });
  const bytes = new Uint8Array(44 + data.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => [...value].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + data.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, data.length * 2, true);
  data.forEach((value, index) => view.setInt16(44 + index * 2, Math.round(Math.max(-1, Math.min(1, value)) * 32767), true));
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}
