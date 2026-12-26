/**
 * 재생에 필요한 부분만 파일에서 읽어 잠시 들고 있습니다. 곡 길이와 상관없이 메모리는 블록 수로 제한됩니다.
 */
import { readWavFormat, readWavFrames, type WavFormat } from '../../domain/audio/wav';

export const BLOCK_FRAMES = 32768;
/** 스테레오 기준 약 16MB */
export const MAX_BLOCKS = 64;

export interface SoundData {
  format: WavFormat;
  channels: number;
}

export interface SoundBlocks {
  /** 형식을 아직 모르면 읽기 시작하고 null을 돌려줍니다. */
  describe(soundId: string): SoundData | null;
  /** [from, to) 프레임이 모두 있으면 `from`부터의 채널 데이터를 주고, 없으면 읽기 시작하고 null입니다. */
  read(soundId: string, from: number, to: number): Float32Array[] | null;
  /** 지금까지 시작한 읽기가 끝날 때까지 기다립니다. */
  settled(): Promise<void>;
  /** 새로 읽은 것이 생길 때마다 부릅니다. */
  onLoad(listener: () => void): void;
  clear(): void;
  /** 들고 있는 블록 수 (테스트용) */
  size(): number;
}

export function createSoundBlocks(open: (soundId: string) => Promise<Blob | null>): SoundBlocks {
  const files = new Map<string, { data: Blob; format: WavFormat } | null>();
  const blocks = new Map<string, Float32Array[]>();
  const loading = new Map<string, Promise<void>>();
  let listener = () => {};
  let generation = 0;

  // 얻은 것이 없는 읽기(없는 소리, 실패)는 알리지 않습니다. 알리면 곧바로 다시 읽어 끝없이 돕니다.
  const load = (key: string, work: () => Promise<() => boolean>) => {
    if (loading.has(key)) return;
    const startedIn = generation;
    let stored = false;
    const task = work().then(store => {
      if (startedIn === generation) stored = store();
    }).catch(error => {
      console.warn('[AudioClips] Could not read a sound', error);
    }).finally(() => {
      if (loading.get(key) !== task) return;
      loading.delete(key);
      if (stored) listener();
    });
    loading.set(key, task);
  };

  const file = (soundId: string) => {
    if (files.has(soundId)) return files.get(soundId) ?? null;
    load(soundId, async () => {
      const data = await open(soundId);
      const format = data && await readWavFormat(data);
      // 아직 도착하지 않은 소리는 기억하지 않고 다음에 다시 봅니다.
      return () => {
        if (data) files.set(soundId, format ? { data, format } : null);
        return !!format;
      };
    });
    return null;
  };

  return {
    describe(soundId) {
      const entry = file(soundId);
      return entry && { format: entry.format, channels: Math.min(2, entry.format.channels) };
    },
    read(soundId, from, to) {
      const entry = file(soundId);
      if (!entry) return null;
      const { data, format } = entry;
      const first = Math.floor(Math.max(0, from) / BLOCK_FRAMES);
      const last = Math.floor(Math.max(0, Math.min(format.frames, to) - 1) / BLOCK_FRAMES);
      const found: Float32Array[][] = [];
      for (let index = first; index <= last; index++) {
        const key = `${soundId}:${index}`;
        const block = blocks.get(key);
        if (block) {
          // 최근에 쓴 블록을 뒤로 보냅니다.
          blocks.delete(key);
          blocks.set(key, block);
          found.push(block);
        } else {
          load(key, async () => {
            const read = await readWavFrames(data, format, index * BLOCK_FRAMES, BLOCK_FRAMES);
            return () => {
              blocks.set(key, read);
              while (blocks.size > MAX_BLOCKS) blocks.delete(blocks.keys().next().value!);
              return true;
            };
          });
        }
      }
      if (found.length !== last - first + 1) return null;
      return found[0].map((_, channel) => {
        const out = new Float32Array(to - from);
        found.forEach((block, i) => {
          const at = (first + i) * BLOCK_FRAMES - from;
          const start = Math.max(0, -at);
          const end = Math.min(block[channel].length, out.length - at);
          if (end > start) out.set(block[channel].subarray(start, end), at + start);
        });
        return out;
      });
    },
    async settled() {
      while (loading.size > 0) await Promise.all(loading.values());
    },
    onLoad(next) { listener = next; },
    clear() {
      generation++;
      files.clear();
      blocks.clear();
      loading.clear();
    },
    size: () => blocks.size,
  };
}
