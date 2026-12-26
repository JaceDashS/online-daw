/**
 * 파형 그림에 쓰는 봉우리 값입니다. 확대 배율이 바뀌어도 파일을 다시 읽지 않습니다.
 */
import { readWavFrames, type WavFormat } from './wav';

export const PEAK_FRAMES = 256;
/** 멀리서 볼 때 쓰는 단계가 앞 단계를 묶는 수 */
const LEVEL_FACTOR = 32;
const READ_FRAMES = PEAK_FRAMES * 1024;

/** `data`는 묶음마다 최소와 최대 한 쌍(-127..127)입니다. */
export interface PeakLevel { frames: number; data: Int8Array }
export interface Peaks { levels: PeakLevel[] }

function coarser(level: PeakLevel): PeakLevel {
  const count = level.data.length / 2;
  const data = new Int8Array(Math.ceil(count / LEVEL_FACTOR) * 2);
  for (let i = 0; i < count; i++) {
    const at = Math.floor(i / LEVEL_FACTOR) * 2;
    if (i % LEVEL_FACTOR === 0) data.set(level.data.subarray(i * 2, i * 2 + 2), at);
    else {
      data[at] = Math.min(data[at], level.data[i * 2]);
      data[at + 1] = Math.max(data[at + 1], level.data[i * 2 + 1]);
    }
  }
  return { frames: level.frames * LEVEL_FACTOR, data };
}

/** 파일을 조각으로 읽어 계산합니다. `shouldStop`이 true가 되면 null입니다. */
export async function computePeaks(file: Blob, format: WavFormat, shouldStop = () => false): Promise<Peaks | null> {
  const data = new Int8Array(Math.ceil(format.frames / PEAK_FRAMES) * 2);
  for (let from = 0; from < format.frames; from += READ_FRAMES) {
    const channels = await readWavFrames(file, format, from, READ_FRAMES);
    if (shouldStop()) return null;
    for (let start = 0; start < channels[0].length; start += PEAK_FRAMES) {
      let min = 0;
      let max = 0;
      const end = Math.min(channels[0].length, start + PEAK_FRAMES);
      for (const channel of channels) {
        for (let i = start; i < end; i++) {
          if (channel[i] < min) min = channel[i];
          else if (channel[i] > max) max = channel[i];
        }
      }
      const at = (from + start) / PEAK_FRAMES * 2;
      data[at] = Math.max(-127, Math.floor(min * 127));
      data[at + 1] = Math.min(127, Math.ceil(max * 127));
    }
  }
  const fine = { frames: PEAK_FRAMES, data };
  return { levels: [fine, coarser(fine)] };
}

/** `[from, to)` 프레임의 최소와 최대(-1..1) */
export function peakRange(peaks: Peaks, from: number, to: number): [number, number] {
  const span = to - from;
  const level = [...peaks.levels].reverse().find(item => item.frames <= span) ?? peaks.levels[0];
  const count = level.data.length / 2;
  const first = Math.max(0, Math.floor(from / level.frames));
  const last = Math.min(count, Math.max(first + 1, Math.ceil(to / level.frames)));
  let min = 0;
  let max = 0;
  for (let i = first; i < last; i++) {
    if (level.data[i * 2] < min) min = level.data[i * 2];
    if (level.data[i * 2 + 1] > max) max = level.data[i * 2 + 1];
  }
  return [min / 127, max / 127];
}
