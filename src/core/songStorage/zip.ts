/**
 * 노래 폴더를 담는 작은 ZIP 모듈입니다.
 *
 * 쓸 때는 압축하지 않아 소리 데이터를 힙에 올리지 않습니다. 읽을 때는 운영체제가 다시 압축한 deflate도 받습니다.
 * ZIP64, 암호화, 분할 압축은 받지 않습니다.
 */
export interface ZipEntry {
  name: string;
  data: Blob;
}

export interface ZipLimits {
  entries: number;
  /** 풀어 놓은 전체 크기 */
  bytes: number;
}
export const ZIP_LIMITS: ZipLimits = { entries: 10_000, bytes: 2 * 1024 ** 3 };

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const UTF8 = 0x0800;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

export function crc32(bytes: Uint8Array, previous = 0): number {
  let crc = ~previous;
  for (let at = 0; at < bytes.length; at++) crc = CRC_TABLE[(crc ^ bytes[at]) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}

async function blobCrc(data: Blob): Promise<number> {
  let crc = 0;
  const reader = data.stream().getReader();
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) crc = crc32(chunk.value, crc);
  return crc;
}

function record(size: number, fill: (view: DataView) => void, name?: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size + (name?.length ?? 0));
  fill(new DataView(bytes.buffer));
  if (name) bytes.set(name, size);
  return bytes;
}

export async function writeZip(entries: ZipEntry[]): Promise<Blob> {
  const parts: BlobPart[] = [];
  const directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  // 1980-01-01. 압축 파일의 날짜는 쓰지 않습니다.
  const date = 0x21;
  for (const { name, data } of entries) {
    const encoded = new TextEncoder().encode(name);
    const crc = await blobCrc(data);
    if (offset + data.size >= 0xffff0000 || entries.length >= 0xffff) {
      throw new Error('This project is too large for a zip file.');
    }
    const header = record(30, view => {
      view.setUint32(0, LOCAL, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, UTF8, true);
      view.setUint16(12, date, true);
      view.setUint32(14, crc, true);
      view.setUint32(18, data.size, true);
      view.setUint32(22, data.size, true);
      view.setUint16(26, encoded.length, true);
    }, encoded);
    const at = offset;
    directory.push(record(46, view => {
      view.setUint32(0, CENTRAL, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, 20, true);
      view.setUint16(8, UTF8, true);
      view.setUint16(14, date, true);
      view.setUint32(16, crc, true);
      view.setUint32(20, data.size, true);
      view.setUint32(24, data.size, true);
      view.setUint16(28, encoded.length, true);
      view.setUint32(42, at, true);
    }, encoded));
    parts.push(header, data);
    offset += header.length + data.size;
  }
  const size = directory.reduce((total, part) => total + part.length, 0);
  const end = record(22, view => {
    view.setUint32(0, END, true);
    view.setUint16(8, entries.length, true);
    view.setUint16(10, entries.length, true);
    view.setUint32(12, size, true);
    view.setUint32(16, offset, true);
  });
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}

const broken = () => new Error('This zip file is damaged or not supported.');
const tooLarge = () => new Error('This zip file is too large to open.');

async function view(source: Blob, from: number, length: number): Promise<DataView> {
  if (from < 0 || from + length > source.size) throw broken();
  return new DataView(await source.slice(from, from + length).arrayBuffer());
}

/** 선언한 크기를 넘는 순간 멈춥니다. 압축 폭탄이 메모리를 채우지 못하게 합니다. */
async function inflate(data: Blob, size: number): Promise<Blob> {
  const reader = data.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      total += chunk.value.length;
      if (total > size) throw broken();
      chunks.push(chunk.value as Uint8Array<ArrayBuffer>);
    }
  } catch {
    void reader.cancel().catch(() => {});
    throw broken();
  }
  if (total !== size) throw broken();
  return new Blob(chunks);
}

export interface ZipFile {
  /** 폴더 항목을 뺀 파일 이름 */
  names: string[];
  read(name: string): Promise<Blob | null>;
}

export async function openZip(source: Blob, limits: ZipLimits = ZIP_LIMITS): Promise<ZipFile> {
  if (source.size > limits.bytes) throw tooLarge();
  // 끝 레코드 뒤에는 최대 65535바이트의 설명이 올 수 있습니다.
  const tailStart = Math.max(0, source.size - 22 - 0xffff);
  const tail = await view(source, tailStart, source.size - tailStart);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END) end--;
  if (end < 0) throw broken();
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  if (tail.getUint16(end + 4, true) !== 0 || count === 0xffff || start === 0xffffffff) throw broken();
  if (count > limits.entries) throw tooLarge();

  const directory = await view(source, start, size);
  const decoder = new TextDecoder();
  const files = new Map<string, { method: number; crc: number; compressed: number; size: number; offset: number }>();
  let total = 0;
  let at = 0;
  for (let index = 0; index < count; index++) {
    if (at + 46 > size || directory.getUint32(at, true) !== CENTRAL) throw broken();
    const flags = directory.getUint16(at + 8, true);
    const entry = {
      method: directory.getUint16(at + 10, true),
      crc: directory.getUint32(at + 16, true),
      compressed: directory.getUint32(at + 20, true),
      size: directory.getUint32(at + 24, true),
      offset: directory.getUint32(at + 42, true),
    };
    const nameLength = directory.getUint16(at + 28, true);
    if (at + 46 + nameLength > size) throw broken();
    const name = decoder.decode(new Uint8Array(directory.buffer, at + 46, nameLength));
    at += 46 + nameLength + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
    if (name.endsWith('/')) continue;
    if (flags & 1 || (entry.method !== 0 && entry.method !== 8)) throw broken();
    if (/(^|[/\\])\.\.([/\\]|$)|^[/\\]|\\|^[a-z]:/i.test(name) || files.has(name)) throw broken();
    total += entry.size;
    if (total > limits.bytes) throw tooLarge();
    files.set(name, entry);
  }

  return {
    names: [...files.keys()],
    async read(name) {
      const entry = files.get(name);
      if (!entry) return null;
      const header = await view(source, entry.offset, 30);
      if (header.getUint32(0, true) !== LOCAL) throw broken();
      const from = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
      if (from + entry.compressed > source.size) throw broken();
      const stored = source.slice(from, from + entry.compressed);
      if (entry.method === 0 && entry.compressed !== entry.size) throw broken();
      const data = entry.method === 0 ? stored : await inflate(stored, entry.size);
      if (await blobCrc(data) !== entry.crc) throw broken();
      return data;
    },
  };
}
