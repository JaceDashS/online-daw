import path from 'node:path';
import type { LoadedFile } from '../src/types/electron';

export function decodeSelectedFile(filePath: string, bytes: Buffer, paths = path): LoadedFile {
  const fileName = paths.basename(filePath);
  const common = { canceled: false as const, fileName, filePath };
  if (/\.zip$/i.test(fileName)) return { ...common, kind: 'zip', content: new Uint8Array(bytes) };
  if (/\.midi?$/i.test(fileName)) return { ...common, kind: 'binary', content: bytes.toString('base64') };
  const content = bytes.toString('utf8');
  const declared = JSON.parse(content)?.midiFileName;
  const midiFileName = typeof declared === 'string' && /^[^/\\:]+\.midi?$/i.test(declared)
    ? declared : paths.parse(fileName).name + '.mid';
  return { ...common, kind: 'text', content, midiFileName };
}
