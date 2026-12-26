import { getInstrument, type SynthId, type SynthPreset } from './instruments';

/** 감쇠 악기의 시정수를 정하는 기준 음(가온 다) */
const REFERENCE_HZ = 261.63;
const VIBRATO_FADE_SECONDS = 0.3;

const waves = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>();
const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

function getWave(context: BaseAudioContext, id: SynthId, preset: SynthPreset, midi: number, nyquist: number): PeriodicWave | null {
  const { harmonics, formants } = preset;
  if (!harmonics && !formants) return null;
  const key = formants ? `${id}:${midi}` : id;
  let cache = waves.get(context);
  if (!cache) waves.set(context, cache = new Map());
  let wave = cache.get(key);
  if (wave) return wave;
  const frequency = 440 * 2 ** ((midi - 69) / 12);
  const amplitudes = harmonics ?? Array.from(
    { length: Math.max(1, Math.min(64, Math.floor(nyquist / frequency))) },
    (_, index) => {
      const hz = frequency * (index + 1);
      const resonance = formants!.reduce((sum, f) => sum + f.gain * Math.exp(-(((hz - f.hz) / f.width) ** 2)), 0);
      // 가장 낮은 음역에서도 음높이가 들리도록 기본음은 따로 남깁니다.
      return ((index === 0 ? 0.5 : 0.08) + resonance) / Math.sqrt(index + 1);
    },
  );
  // 사인 항만 쓰면 파형이 0에서 시작합니다.
  wave = context.createPeriodicWave(new Float32Array(amplitudes.length + 1), new Float32Array([0, ...amplitudes]));
  cache.set(key, wave);
  return wave;
}

/** 다시 렌더링해도 같은 소리가 나도록 고정한 씨앗의 잡음입니다. */
function getNoise(context: BaseAudioContext): AudioBuffer {
  let buffer = noiseBuffers.get(context);
  if (buffer) return buffer;
  const rate = context.sampleRate;
  buffer = context.createBuffer(1, rate, rate);
  const data = buffer.getChannelData(0);
  let seed = 1;
  for (let index = 0; index < data.length; index += 1) {
    seed = (seed * 48271) % 2147483647;
    data[index] = (seed / 2147483647) * 2 - 1;
  }
  noiseBuffers.set(context, buffer);
  return buffer;
}

/**
 * Start a filtered oscillator voice; duration is the remaining time until note-off.
 * With `Infinity` the voice sounds until `release` is called (a held key).
 * `elapsed` is how long the note has already been held when playback starts inside it.
 * `sources` holds everything to stop; `pitched` holds the sources that follow pitch bend.
 * `gain` is what an early release ramps down, starting from `hold` when it is set.
 */
export function startSynthVoice(
  context: BaseAudioContext, destination: AudioNode, id: SynthId, midi: number,
  velocityGain: number, start: number, duration: number, elapsed = 0,
) {
  const instrument = getInstrument(id);
  if (instrument?.kind !== 'synth') throw new Error(`Not a synth instrument: ${id}`);
  const preset: SynthPreset = instrument.preset;
  const frequency = 440 * 2 ** ((midi - 69) / 12);
  const nyquist = (context.sampleRate || 44100) / 2;

  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  const cutoff = Math.min(preset.cutoff + (preset.keyTrack ?? 0) * frequency, nyquist * 0.9);
  if (preset.q !== undefined) filter.Q.value = preset.q;
  if (preset.filterEnvelope) {
    const { from, tau } = preset.filterEnvelope;
    const opening = cutoff * (1 + (from - 1) * Math.exp(-elapsed / tau));
    filter.frequency.setValueAtTime(Math.min(opening, nyquist * 0.9), start);
    filter.frequency.setTargetAtTime(cutoff, start, tau);
  } else {
    filter.frequency.value = cutoff;
  }
  const gain = context.createGain();
  filter.connect(gain);
  // 건반을 뗄 때 쓰는 게인입니다. 값이 늘 1이라 `hold`부터 이어서 램프할 수 있습니다.
  const output = preset.releaseOnEnvelope ? gain : context.createGain();
  if (output !== gain) gain.connect(output);
  output.connect(destination);

  // A short note releases from the point reached in the attack or decay.
  const peak = 0.25 * velocityGain * (preset.level ?? 1) / preset.oscillators.length;
  const attack = Math.min(duration, preset.attack);
  const end = start + duration;
  gain.gain.setValueAtTime(0, start);
  if (preset.decayTau !== undefined) {
    // 높은 음일수록 빨리 사라집니다.
    const tau = preset.decayTau * Math.min(2, Math.max(0.35, (REFERENCE_HZ / frequency) ** 0.4));
    const floor = peak * preset.sustain;
    const struck = floor + (peak - floor) * Math.exp(-elapsed / tau);
    const attackLevel = struck * (attack / preset.attack);
    gain.gain.linearRampToValueAtTime(attackLevel, start + attack);
    if (duration > attack) {
      gain.gain.setTargetAtTime(floor, start + attack, tau);
      if (Number.isFinite(end)) {
        gain.gain.setValueAtTime(floor + (attackLevel - floor) * Math.exp(-(duration - attack) / tau), end);
      }
    }
  } else {
    gain.gain.linearRampToValueAtTime(peak * (attack / preset.attack), start + attack);
    const decay = Math.min(duration - attack, preset.decay);
    if (decay > 0) {
      const level = peak * (1 - (1 - preset.sustain) * decay / preset.decay);
      gain.gain.linearRampToValueAtTime(level, start + attack + decay);
      if (Number.isFinite(end) && duration > preset.attack + preset.decay) {
        gain.gain.setValueAtTime(level, end);
      }
    }
  }
  if (Number.isFinite(end)) gain.gain.linearRampToValueAtTime(0, end + preset.release);

  const sources: AudioScheduledSourceNode[] = [];
  const pitched: OscillatorNode[] = [];
  const run = (source: AudioScheduledSourceNode, stop = end + preset.release) => {
    source.start(start);
    if (Number.isFinite(stop)) source.stop(stop);
    sources.push(source);
  };
  const createOscillator = (hz: number, cents: number) => {
    const oscillator = context.createOscillator();
    oscillator.frequency.value = Math.min(hz, nyquist);
    oscillator.detune.value = cents;
    pitched.push(oscillator);
    return oscillator;
  };

  const wave = getWave(context, id, preset, midi, nyquist);
  for (const { type, cents } of preset.oscillators) {
    const oscillator = createOscillator(frequency, cents);
    if (wave) oscillator.setPeriodicWave(wave);
    else oscillator.type = type!;
    oscillator.connect(filter);
  }

  if (preset.fm) {
    const { ratio, index, endIndex, tau } = preset.fm;
    const modulatorHz = frequency * ratio;
    // 높은 음에서는 측파대가 나이퀴스트를 넘어 접히므로 변조 깊이를 줄입니다.
    const limit = Math.max(0, (nyquist - frequency) / modulatorHz - 1);
    const first = Math.min(limit, endIndex + (index - endIndex) * Math.exp(-elapsed / tau));
    const depth = context.createGain();
    depth.gain.setValueAtTime(first * modulatorHz, start);
    depth.gain.setTargetAtTime(Math.min(limit, endIndex) * modulatorHz, start, tau);
    for (const carrier of [...pitched]) depth.connect(carrier.frequency);
    const modulator = createOscillator(modulatorHz, 0);
    modulator.connect(depth);
  }

  const oscillators = [...pitched];
  for (const oscillator of oscillators) run(oscillator);

  if (preset.vibrato) {
    const { hz, cents, delay } = preset.vibrato;
    const lfo = context.createOscillator();
    lfo.frequency.value = hz;
    const depth = context.createGain();
    const from = start + Math.max(0, delay - elapsed);
    depth.gain.setValueAtTime(0, start);
    depth.gain.setValueAtTime(0, from);
    depth.gain.linearRampToValueAtTime(cents, from + VIBRATO_FADE_SECONDS);
    lfo.connect(depth);
    // 한 파형만 흔들어도 비브라토와 맥놀이가 함께 나며, detune의 오디오 속도 계산이 절반이 됩니다.
    depth.connect(oscillators[0].detune);
    run(lfo);
  }

  if (preset.noise) {
    const { gain: amount, ratio, seconds } = preset.noise;
    // 이미 지나간 타현 소음은 다시 내지 않습니다.
    if (seconds === undefined || elapsed === 0) {
      const noise = context.createBufferSource();
      noise.buffer = getNoise(context);
      noise.loop = true;
      const band = context.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = Math.min(frequency * ratio, nyquist * 0.8);
      const level = context.createGain();
      // 필터 앞의 게인이 음량 envelope의 파형 수에 맞춰지지 않도록 파형 수를 곱합니다.
      level.gain.value = amount * preset.oscillators.length;
      noise.connect(band);
      band.connect(level);
      level.connect(gain);
      if (seconds !== undefined) level.gain.setTargetAtTime(0, start, seconds / 3);
      run(noise, seconds === undefined ? undefined : Math.min(start + seconds, end + preset.release));
    }
  }

  return {
    sources, pitched, gain: output, hold: output === gain ? undefined : 1,
    releaseSeconds: preset.release, end: end + preset.release,
  };
}
