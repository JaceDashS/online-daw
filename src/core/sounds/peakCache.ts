/**
 * 소리마다 한 번 계산한 파형 값을 들고 있습니다.
 */
import { computePeaks, type Peaks } from '../../domain/audio/peaks';
import { readWavFormat, type WavFormat } from '../../domain/audio/wav';
import { getDocumentGeneration } from '../../store/projectState';
import { getSound, hasSound } from './soundStore';

export interface SoundWave { peaks: Peaks; format: WavFormat }

const waves = new Map<string, SoundWave | null>();
const pending = new Set<string>();
const listeners = new Set<() => void>();
let generation = getDocumentGeneration();
/** 긴 파일 여러 개를 한꺼번에 읽지 않게 차례로 계산합니다. */
let queue: Promise<void> = Promise.resolve();

export const subscribeWaves = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

/** 아직 없으면 계산을 시작하고 null을 돌려줍니다. */
export function getSoundWave(soundId: string): SoundWave | null {
  if (generation !== getDocumentGeneration()) {
    generation = getDocumentGeneration();
    waves.clear();
    pending.clear();
  }
  const known = waves.get(soundId);
  if (known !== undefined) return known;
  if (pending.has(soundId) || !hasSound(soundId)) return null;
  pending.add(soundId);
  const startedIn = generation;
  const stale = () => startedIn !== getDocumentGeneration();
  queue = queue.then(async () => {
    const data = await getSound(soundId);
    const format = data && await readWavFormat(data);
    const peaks = format && await computePeaks(data, format, stale);
    if (stale()) return;
    pending.delete(soundId);
    waves.set(soundId, peaks ? { peaks, format } : null);
    listeners.forEach(listener => listener());
  }).catch(error => {
    console.warn('[Waveform] Could not read a sound', error);
  });
  return null;
}
