/**
 * 지금 문서의 소리 자산입니다.
 *
 * 목록(메타데이터)은 project.audioFiles에 있어 저장 파일과 복구 사본에 함께 남고,
 * 데이터는 여기에만 있습니다. 소리 파일은 한 번 더하면 바뀌지 않습니다.
 */
import { soundFileName } from '../../domain/sounds';
import { getDocumentGeneration, getProject } from '../../store/projectState';
import { notifyProjectChange, subscribeToProjectChanges } from '../../store/projectEvents';
import type { Project, ProjectAudioFile } from '../../types/project';
import { showWarning } from '../../utils/toastStore';
import { generateUUID } from '../sync/utils/uuid';
import { createSoundBytes, type SoundBytes } from './soundBytes';

export interface SoundDescription {
  originalName: string;
  /** 점을 뺀 확장자. 예: wav */
  extension: string;
  sampleRate: number;
  channels: number;
  /** 채널 하나의 샘플 수 */
  frames: number;
}

/** 곡이 실제로 쓰는 소리의 ID. 실행 취소로 되살아날 수 있는 것도 넣어야 합니다. */
export type SoundUsage = (project: Project) => ReadonlySet<string>;

let backend: SoundBytes | null = null;
const bytes = () => backend ??= createSoundBytes(generateUUID());
/** 데이터를 갖고 있는 ID */
const present = new Set<string>();
/** 디스크의 파일에 들어 있는 ID */
const saved = new Set<string>();
let usage: SoundUsage | null = null;
let generation = getDocumentGeneration();
let holds = 0;

/** 정하지 않으면 목록의 모든 소리를 쓰는 것으로 봅니다. */
export const setSoundUsage = (next: SoundUsage | null) => { usage = next; };

export function listSounds(project: Project = getProject()): ProjectAudioFile[] {
  const all = project.audioFiles ?? [];
  if (!usage) return all;
  const used = usage(project);
  return all.filter(sound => used.has(sound.id));
}

export const hasSound = (id: string) => present.has(id);
export const getSound = async (id: string): Promise<Blob | null> => present.has(id) ? bytes().get(id) : null;
export const missingSounds = () => listSounds().filter(sound => !present.has(sound.id));
export const hasUnsavedSounds = () => listSounds().some(sound => present.has(sound.id) && !saved.has(sound.id));
export const markSoundsSaved = (ids: Iterable<string>) => { for (const id of ids) saved.add(id); };
/** 저장해 둔 곳이 사라졌습니다. */
export const markSoundsUnsaved = () => saved.clear();

/** 파일에서 읽은 데이터를 넣습니다. 목록은 곧 불러올 프로젝트가 갖고 있습니다. */
export async function restoreSound(id: string, data: Blob): Promise<void> {
  await bytes().put(id, data);
  present.add(id);
}

export async function addSound(
  data: Blob | ArrayBuffer | Uint8Array<ArrayBuffer>, description: SoundDescription,
): Promise<string> {
  const project = getProject();
  const startedIn = getDocumentGeneration();
  const id = generateUUID();
  const blob = data instanceof Blob ? data : new Blob([data]);
  const entry: ProjectAudioFile = {
    id,
    file: soundFileName(id, description.extension),
    originalName: description.originalName,
    sampleRate: description.sampleRate,
    channels: description.channels,
    frames: description.frames,
    byteLength: blob.size,
  };
  await restoreSound(id, blob);
  if (startedIn !== getDocumentGeneration()) {
    present.delete(id);
    await bytes().delete(id);
    throw new Error('The project changed while the sound was being added');
  }
  project.audioFiles = [...project.audioFiles ?? [], entry];
  notifyProjectChange({ type: 'sounds' });
  return id;
}

/** 저장하는 동안에는 문서가 바뀌어도 데이터를 지우지 않습니다. */
export function holdSounds(): () => void {
  holds++;
  return () => {
    holds--;
    dropUnlisted();
  };
}

function dropUnlisted(): void {
  if (holds > 0) return;
  const listed = new Set((getProject().audioFiles ?? []).map(sound => sound.id));
  for (const id of present) {
    if (listed.has(id)) continue;
    present.delete(id);
    void bytes().delete(id).catch(() => {});
  }
}

subscribeToProjectChanges((event) => {
  if (event.type !== 'replace' || generation === getDocumentGeneration()) return;
  generation = getDocumentGeneration();
  saved.clear();
  dropUnlisted();
  const missing = missingSounds().length;
  if (missing > 0) {
    showWarning(`${missing} ${missing === 1 ? 'sound of this project is' : 'sounds of this project are'} missing.`, 10000);
  }
});

/** 앱 시작에 부릅니다. 앞서 닫힌 페이지가 남긴 임시 소리를 지웁니다. */
export function startSoundStore(): void {
  bytes();
}
