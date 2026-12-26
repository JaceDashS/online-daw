/**
 * WAV(RIFF) 파일의 머리말 읽기와 PCM 변환입니다. 긴 파일을 조각으로 읽을 수 있게
 * 데이터 전체를 메모리에 올리지 않는 함수만 둡니다.
 */
export type WavEncoding = 'pcm8' | 'pcm16' | 'pcm24' | 'pcm32' | 'float32';

export interface WavFormat {
  encoding: WavEncoding;
  sampleRate: number;
  channels: number;
  /** 샘플 하나(모든 채널)의 바이트 수 */
  blockAlign: number;
  dataOffset: number;
  frames: number;
}

const PCM = 1;
const FLOAT = 3;
const EXTENSIBLE = 0xfffe;

const fourCC = (view: DataView, at: number) =>
  String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));

function encodingOf(tag: number, bits: number): WavEncoding | null {
  if (tag === FLOAT && bits === 32) return 'float32';
  if (tag !== PCM) return null;
  return bits === 8 ? 'pcm8' : bits === 16 ? 'pcm16' : bits === 24 ? 'pcm24' : bits === 32 ? 'pcm32' : null;
}

/** 그대로 조각 내어 재생할 수 있는 PCM WAV면 형식을 돌려주고 아니면 null입니다. */
export async function readWavFormat(file: Blob): Promise<WavFormat | null> {
  const view = async (from: number, length: number) =>
    new DataView(await file.slice(from, from + length).arrayBuffer());
  const head = await view(0, 12);
  if (head.byteLength < 12 || fourCC(head, 0) !== 'RIFF' || fourCC(head, 8) !== 'WAVE') return null;
  let format: Omit<WavFormat, 'dataOffset' | 'frames'> | null = null;
  for (let at = 12; at + 8 <= file.size;) {
    const chunk = await view(at, 8);
    const id = fourCC(chunk, 0);
    const size = chunk.getUint32(4, true);
    if (id === 'fmt ') {
      const body = await view(at + 8, Math.min(size, 40));
      if (body.byteLength < 16) return null;
      let tag = body.getUint16(0, true);
      if (tag === EXTENSIBLE && body.byteLength >= 26) tag = body.getUint16(24, true);
      const channels = body.getUint16(2, true);
      const sampleRate = body.getUint32(4, true);
      const blockAlign = body.getUint16(12, true);
      const bits = body.getUint16(14, true);
      const encoding = encodingOf(tag, bits);
      if (!encoding || channels < 1 || channels > 32 || sampleRate < 3000 || sampleRate > 768000
        || blockAlign !== channels * bits / 8) return null;
      format = { encoding, sampleRate, channels, blockAlign };
    } else if (id === 'data') {
      if (!format) return null;
      // 녹음기가 길이를 채우지 않았거나 잘린 파일은 있는 데까지 씁니다.
      const bytes = Math.min(size === 0 ? Infinity : size, file.size - at - 8);
      const frames = Math.floor(bytes / format.blockAlign);
      return frames > 0 ? { ...format, dataOffset: at + 8, frames } : null;
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

/** 인터리브된 PCM 바이트를 채널별 Float32로 바꿉니다. 채널은 둘까지만 씁니다. */
export function decodePcm(bytes: ArrayBuffer, format: WavFormat): Float32Array<ArrayBuffer>[] {
  const view = new DataView(bytes);
  const frames = Math.floor(bytes.byteLength / format.blockAlign);
  const width = format.blockAlign / format.channels;
  const read: (at: number) => number = {
    pcm8: (at: number) => (view.getUint8(at) - 128) / 128,
    pcm16: (at: number) => view.getInt16(at, true) / 32768,
    pcm24: (at: number) => (view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getInt8(at + 2) << 16)) / 8388608,
    pcm32: (at: number) => view.getInt32(at, true) / 2147483648,
    float32: (at: number) => view.getFloat32(at, true),
  }[format.encoding];
  return Array.from({ length: Math.min(2, format.channels) }, (_, channel) => {
    const data = new Float32Array(frames);
    let at = channel * width;
    for (let frame = 0; frame < frames; frame++, at += format.blockAlign) data[frame] = read(at);
    return data;
  });
}

/** `from` 프레임부터 `count` 프레임의 바이트 범위를 읽습니다. */
export async function readWavFrames(
  file: Blob, format: WavFormat, from: number, count: number,
): Promise<Float32Array<ArrayBuffer>[]> {
  const first = Math.max(0, Math.min(format.frames, from));
  const last = Math.max(first, Math.min(format.frames, from + count));
  const slice = file.slice(format.dataOffset + first * format.blockAlign, format.dataOffset + last * format.blockAlign);
  return decodePcm(await slice.arrayBuffer(), format);
}

export function wavHeader(frames: number, sampleRate: number, channels: number): Uint8Array<ArrayBuffer> {
  const bytes = frames * channels * 2;
  const view = new DataView(new ArrayBuffer(44));
  const text = (at: number, value: string) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, PCM, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, bytes, true);
  return new Uint8Array(view.buffer);
}

/** `from`부터 `to` 앞까지의 프레임을 16비트 인터리브 PCM으로 바꿉니다. */
export function encodePcm16(channels: readonly Float32Array[], from: number, to: number): Uint8Array<ArrayBuffer> {
  const out = new DataView(new ArrayBuffer((to - from) * channels.length * 2));
  let at = 0;
  for (let frame = from; frame < to; frame++) {
    for (const data of channels) {
      // 읽을 때 32768로 나누므로 같은 배율로 쓰고 범위만 자릅니다.
      out.setInt16(at, Math.max(-32768, Math.min(32767, Math.round(data[frame] * 32768))), true);
      at += 2;
    }
  }
  return new Uint8Array(out.buffer);
}
