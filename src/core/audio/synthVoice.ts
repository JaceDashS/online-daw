import type { SynthId } from './instruments';

type SynthPreset = {
  oscillators: { type: OscillatorType; cents: number }[];
  cutoff: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
};

const presets: Record<SynthId, SynthPreset> = {
  bass: {
    oscillators: [{ type: 'sawtooth', cents: 0 }, { type: 'square', cents: -1200 }],
    cutoff: 900, attack: 0.005, decay: 0.12, sustain: 0.7, release: 0.08,
  },
  pad: {
    oscillators: [{ type: 'sawtooth', cents: -7 }, { type: 'sawtooth', cents: 7 }],
    cutoff: 2200, attack: 0.25, decay: 0.15, sustain: 0.85, release: 0.5,
  },
  lead: {
    oscillators: [{ type: 'square', cents: 0 }],
    cutoff: 3500, attack: 0.005, decay: 0.08, sustain: 0.8, release: 0.12,
  },
};

/**
 * Start a filtered oscillator voice; duration is the remaining time until note-off.
 * With `Infinity` the voice sounds until `release` is called (a held key).
 */
export function startSynthVoice(
  context: AudioContext, destination: AudioNode, id: SynthId, midi: number,
  velocityGain: number, start: number, duration: number,
) {
  const preset = presets[id];
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = preset.cutoff;
  const gain = context.createGain();
  filter.connect(gain);
  gain.connect(destination);

  // A short note releases from the point reached in the attack or decay.
  const peak = 0.25 * velocityGain / preset.oscillators.length;
  const attack = Math.min(duration, preset.attack);
  const attackLevel = peak * (attack / preset.attack);
  const end = start + duration;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(attackLevel, start + attack);
  const decay = Math.min(duration - attack, preset.decay);
  if (decay > 0) {
    const level = peak * (1 - (1 - preset.sustain) * decay / preset.decay);
    gain.gain.linearRampToValueAtTime(level, start + attack + decay);
    if (Number.isFinite(end) && duration > preset.attack + preset.decay) {
      gain.gain.setValueAtTime(level, end);
    }
  }
  if (Number.isFinite(end)) gain.gain.linearRampToValueAtTime(0, end + preset.release);

  const frequency = 440 * 2 ** ((midi - 69) / 12);
  const sources = preset.oscillators.map(({ type, cents }) => {
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    oscillator.detune.value = cents;
    oscillator.connect(filter);
    oscillator.start(start);
    if (Number.isFinite(end)) oscillator.stop(end + preset.release);
    return oscillator;
  });
  return { sources, gain, releaseSeconds: preset.release, end: end + preset.release };
}
