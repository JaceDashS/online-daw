/**
 * 복구 사본의 저장 형식입니다.
 *
 * 프로젝트 하나를 헤더 한 개와 노트 묶음 여러 개로 나눠 저장합니다.
 * IndexedDB의 put은 호출한 자리에서 structured clone을 하므로, 묶음으로 나눠야 메인 스레드가 오래 막히지 않습니다.
 */
import type { MidiControlChange, MidiPitchBend, MidiNote, MidiPart, Project } from '../../types/project';

export const RECOVERY_FORMAT_VERSION = 1;
/** 묶음 하나에 담는 노트와 컨트롤 체인지의 최대 개수 */
export const RECOVERY_CHUNK_ITEMS = 2000;

export interface RecoveryHeader {
  formatVersion: number;
  projectName: string;
  savedAt: number;
  trackCount: number;
  noteCount: number;
  chunkCount: number;
  /** 파트의 노트와 컨트롤 체인지를 비운 프로젝트 */
  project: Project;
}

type PartItems = 'notes' | 'controlChanges' | 'pitchBends';
interface Segment {
  part: number;
  field: PartItems;
  items: Array<MidiNote | MidiControlChange | MidiPitchBend>;
}
export interface RecoveryChunk {
  segments: Segment[];
}
export type RecoveryRecord = RecoveryHeader | RecoveryChunk;

/**
 * 지금 상태의 스냅샷을 저장 레코드로 만듭니다.
 * 트랙·타이밍·파트 객체는 제자리에서 수정되므로 복사하고, 노트 객체는 교체만 되므로 배열만 잘라 둡니다.
 */
export function toRecoveryRecords(
  project: Project, projectName: string, savedAt: number, chunkItems = RECOVERY_CHUNK_ITEMS,
): RecoveryRecord[] {
  const { midiParts, ...rest } = project;
  const chunks: RecoveryChunk[] = [];
  let room = 0;
  let noteCount = 0;
  const add = (part: number, field: PartItems, items: Segment['items']) => {
    for (let from = 0; from < items.length;) {
      if (room === 0) {
        chunks.push({ segments: [] });
        room = chunkItems;
      }
      const slice = items.slice(from, from + room);
      chunks[chunks.length - 1].segments.push({ part, field, items: slice });
      from += slice.length;
      room -= slice.length;
    }
  };
  const emptied = midiParts.map((part, index) => {
    const { notes, controlChanges, pitchBends, ...properties } = part;
    noteCount += notes.length;
    add(index, 'notes', notes);
    if (controlChanges) add(index, 'controlChanges', controlChanges);
    if (Array.isArray(pitchBends)) add(index, 'pitchBends', pitchBends);
    return {
      ...properties, notes: [], ...(controlChanges && { controlChanges: [] }),
      ...(Array.isArray(pitchBends) && { pitchBends: [] }),
    } as MidiPart;
  });
  const header: RecoveryHeader = {
    formatVersion: RECOVERY_FORMAT_VERSION,
    projectName,
    savedAt,
    trackCount: project.tracks.length,
    noteCount,
    chunkCount: chunks.length,
    project: { ...structuredClone(rest), midiParts: emptied },
  };
  return [header, ...chunks];
}

export function isRecoveryHeader(value: unknown): value is RecoveryHeader {
  const header = value as RecoveryHeader | undefined;
  return !!header && typeof header === 'object' && Number.isInteger(header.formatVersion)
    && typeof header.projectName === 'string' && Number.isFinite(header.savedAt)
    && Number.isFinite(header.trackCount) && Number.isFinite(header.noteCount)
    && Number.isInteger(header.chunkCount) && !!header.project && typeof header.project === 'object';
}

/** 저장 레코드를 프로젝트로 되돌립니다. 빠지거나 깨진 레코드가 있으면 던집니다. 입력 객체를 채워 씁니다. */
export function fromRecoveryRecords(records: unknown[]): { header: RecoveryHeader; project: Project } {
  const [header, ...chunks] = records;
  if (!isRecoveryHeader(header) || header.formatVersion !== RECOVERY_FORMAT_VERSION
    || chunks.length !== header.chunkCount || !Array.isArray(header.project.midiParts)) {
    throw new Error('Unreadable recovery copy');
  }
  const { project } = header;
  for (const chunk of chunks as RecoveryChunk[]) {
    for (const { part, field, items } of chunk.segments) {
      const target = project.midiParts[part][field] as Segment['items'];
      for (const item of items) target.push(item);
    }
  }
  return { header, project };
}
