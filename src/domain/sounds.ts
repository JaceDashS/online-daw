/**
 * 소리 파일 항목의 이름 규칙과 검사입니다. 화면과 저장소에 기대지 않습니다.
 */
import type { ProjectAudioFile } from '../types/project';

const SOUND_ID = /^[A-Za-z0-9_-]{1,64}$/;
const EXTENSION = /^[a-z0-9]{1,8}$/;

export function soundFileName(id: string, extension: string): string {
  const ext = extension.replace(/^\./, '').toLowerCase();
  if (!SOUND_ID.test(id) || !EXTENSION.test(ext)) throw new Error('Invalid sound file name');
  return `${id}.${ext}`;
}

const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

export function isAudioFile(value: unknown): value is ProjectAudioFile {
  const entry = value as ProjectAudioFile | null;
  return !!entry && typeof entry === 'object'
    && typeof entry.id === 'string' && SOUND_ID.test(entry.id)
    && typeof entry.file === 'string' && entry.file.startsWith(`${entry.id}.`)
    && EXTENSION.test(entry.file.slice(entry.id.length + 1))
    && typeof entry.originalName === 'string'
    && count(entry.sampleRate) && entry.sampleRate > 0
    && count(entry.channels) && entry.channels > 0
    && count(entry.frames) && count(entry.byteLength);
}

/** 읽을 수 있는 항목만 남깁니다. 같은 ID는 처음 것만 씁니다. */
export function repairAudioFiles(value: unknown): ProjectAudioFile[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.filter((entry): entry is ProjectAudioFile => {
    if (!isAudioFile(entry) || seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
}
