/**
 * 고른 오디오 파일을 재생할 수 있는 PCM WAV로 만듭니다.
 */
import { encodePcm16, readWavFormat, wavHeader } from '../../domain/audio/wav';

/** 1시간 스테레오 48kHz 16비트가 약 690MB이고, zip 저장의 한도 2GB 안에 남아야 합니다. */
export const MAX_WAV_BYTES = 1024 ** 3;
/** 압축 형식은 브라우저가 통째로 풀어 메모리에 올리므로 더 작게 받습니다. */
export const MAX_ENCODED_BYTES = 200 * 1024 ** 2;
export const MAX_DECODED_SECONDS = 30 * 60;
/** 풀 때의 샘플레이트 */
const DECODE_RATE = 48000;
const CHUNK_FRAMES = 1 << 19;

export const AUDIO_FILE_ACCEPT = '.wav,.mp3,.ogg,.oga,.flac,.m4a';
export const isImportableAudio = (file: { name: string; type?: string }): boolean =>
  /\.(wav|mp3|ogg|oga|flac|m4a)$/i.test(file.name) || !!file.type?.startsWith('audio/') && !/midi/.test(file.type);

/** 사용자에게 그대로 보여 주는 이유를 담습니다. */
export class AudioImportError extends Error {}

export interface PreparedSound {
  data: Blob;
  originalName: string;
  sampleRate: number;
  channels: number;
  frames: number;
}

export interface PrepareOptions {
  signal?: AbortSignal;
  /** 0에서 1 */
  onProgress?: (fraction: number) => void;
  /** 테스트가 브라우저 디코더를 대신합니다. */
  decode?: (data: ArrayBuffer) => Promise<Pick<AudioBuffer, 'numberOfChannels' | 'length' | 'sampleRate' | 'getChannelData'>>;
  durationOf?: (file: Blob) => Promise<number | null>;
}

const decodeInBrowser = (data: ArrayBuffer) => new OfflineAudioContext(2, 1, DECODE_RATE).decodeAudioData(data);

/** 풀기 전에 길이를 알아봅니다. 알 수 없으면 null입니다. */
function mediaDuration(file: Blob): Promise<number | null> {
  if (typeof Audio === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    const audio = new Audio();
    const url = URL.createObjectURL(file);
    const done = (value: number | null) => {
      clearTimeout(timer);
      audio.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => done(null), 5000);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) ? audio.duration : null);
    audio.onerror = () => done(null);
    audio.src = url;
  });
}

const megabytes = (bytes: number) => `${Math.round(bytes / 1024 ** 2)} MB`;

export async function prepareSound(file: Blob, name: string, options: PrepareOptions = {}): Promise<PreparedSound> {
  const { signal, onProgress = () => {}, decode = decodeInBrowser, durationOf = mediaDuration } = options;
  signal?.throwIfAborted();
  const format = await readWavFormat(file);
  if (format) {
    if (file.size > MAX_WAV_BYTES) {
      throw new AudioImportError(`${name} is too large. WAV files up to ${megabytes(MAX_WAV_BYTES)} can be imported, so that the project can still be saved.`);
    }
    onProgress(1);
    return { data: file, originalName: name, sampleRate: format.sampleRate, channels: format.channels, frames: format.frames };
  }

  const tooLong = () => new AudioImportError(
    `${name} is too long. Compressed files up to ${megabytes(MAX_ENCODED_BYTES)} and ${MAX_DECODED_SECONDS / 60} minutes can be imported, because the browser holds the whole file in memory to decode it. Convert it to WAV to import more.`,
  );
  if (file.size > MAX_ENCODED_BYTES) throw tooLong();
  const duration = await durationOf(file);
  signal?.throwIfAborted();
  if (duration !== null && duration > MAX_DECODED_SECONDS) throw tooLong();
  onProgress(0.05);

  let buffer: Awaited<ReturnType<typeof decodeInBrowser>> | Awaited<ReturnType<NonNullable<PrepareOptions['decode']>>>;
  try {
    buffer = await decode(await file.arrayBuffer());
  } catch {
    throw new AudioImportError(`${name} could not be decoded. This browser may not support the format, or the file is damaged.`);
  }
  signal?.throwIfAborted();
  if (buffer.length === 0) throw new AudioImportError(`${name} has no sound.`);
  if (buffer.length / buffer.sampleRate > MAX_DECODED_SECONDS) throw tooLong();
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
  const parts: Blob[] = [new Blob([wavHeader(buffer.length, buffer.sampleRate, channels.length)])];
  for (let from = 0; from < buffer.length; from += CHUNK_FRAMES) {
    // 조각마다 Blob으로 넘겨 JavaScript 힙에 모이지 않게 하고, 화면과 취소가 끼어들 틈을 줍니다.
    parts.push(new Blob([encodePcm16(channels, from, Math.min(buffer.length, from + CHUNK_FRAMES))]));
    onProgress(0.5 + 0.5 * Math.min(1, (from + CHUNK_FRAMES) / buffer.length));
    await new Promise(resolve => setTimeout(resolve, 0));
    signal?.throwIfAborted();
  }
  return {
    data: new Blob(parts, { type: 'audio/wav' }), originalName: name,
    sampleRate: buffer.sampleRate, channels: channels.length, frames: buffer.length,
  };
}
