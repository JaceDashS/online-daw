/** 노래 폴더 하나에 쓰고 읽는 순서입니다. 플랫폼마다 SongFolder만 다릅니다. */
import { repairAudioFiles } from '../../domain/sounds';
import type { ProjectAudioFile } from '../../types/project';
import { PROJECT_JSON, SONG_MIDI } from './names';

export interface SongFolder {
  /** 폴더 이름 */
  readonly name: string;
  /** 화면에 보여 줄 위치 */
  readonly location: string;
  /** 쓰기 권한을 확인하고 필요하면 묻습니다. 거절되면 SongFolderError를 던집니다. */
  ensureWritable(): Promise<void>;
  /** 파일이나 폴더가 없으면 null */
  size(path: string): Promise<number | null>;
  read(path: string): Promise<Blob | null>;
  /** 끝까지 쓰지 못하면 있던 내용이 남아야 합니다. */
  write(path: string, data: Blob): Promise<void>;
  remove(path: string): Promise<void>;
}

export type SongFolderProblem = 'gone' | 'permission';

export class SongFolderError extends Error {
  readonly problem: SongFolderProblem;
  constructor(problem: SongFolderProblem) {
    super(problem === 'gone' ? 'The song folder is gone' : 'Writing to the song folder was not allowed');
    this.name = 'SongFolderError';
    this.problem = problem;
  }
}

export interface SongContent {
  json: string;
  midi: Uint8Array<ArrayBuffer>;
  /** JSON에 적은 소리. data가 없으면 쓰지 못합니다. */
  sounds: Array<{ info: ProjectAudioFile; data: Blob | null }>;
}

const soundPath = (info: ProjectAudioFile) => `audio/${info.file}`;

async function listedSounds(folder: SongFolder): Promise<ProjectAudioFile[] | null> {
  const json = await folder.read(PROJECT_JSON);
  if (!json) return null;
  try {
    return repairAudioFiles(JSON.parse(await json.text())?.audioFiles);
  } catch {
    return [];
  }
}

/**
 * 새 소리, project.json, song.mid 순서로 쓰고 모두 성공한 뒤에만 안 쓰는 소리를 지웁니다.
 * 지우는 것은 앞 project.json에 적혀 있던 소리뿐입니다.
 * existing은 이미 이 곡을 담고 있는 폴더입니다. project.json이 없으면 옮겨진 것으로 봅니다.
 */
export async function writeSong(
  folder: SongFolder, content: SongContent, existing: boolean,
): Promise<{ written: string[] }> {
  await folder.ensureWritable();
  const previous = await listedSounds(folder);
  if (existing && previous === null) throw new SongFolderError('gone');
  const written: string[] = [];
  for (const { info, data } of content.sounds) {
    const path = soundPath(info);
    // 0바이트 파일은 중간에 끊긴 흔적이므로 다시 씁니다. 그 밖의 소리 파일은 고치지 않습니다.
    if (!await folder.size(path)) {
      if (!data) continue;
      await folder.write(path, data);
    }
    written.push(info.id);
  }
  await folder.write(PROJECT_JSON, new Blob([content.json], { type: 'application/json' }));
  await folder.write(SONG_MIDI, new Blob([content.midi], { type: 'audio/midi' }));
  const kept = new Set(content.sounds.map(sound => sound.info.file));
  for (const old of previous ?? []) {
    if (kept.has(old.file)) continue;
    // 지우지 못해도 저장은 끝났습니다. 남은 파일은 해가 없습니다.
    await folder.remove(soundPath(old)).catch(() => {});
  }
  return { written };
}

export interface LoadedSong {
  json: string;
  /** 읽지 못한 소리는 빠집니다. */
  sounds: Map<string, Blob>;
}

export async function readSongSounds(
  json: string, read: (path: string) => Promise<Blob | null>,
): Promise<LoadedSong> {
  const sounds = new Map<string, Blob>();
  for (const info of repairAudioFiles(JSON.parse(json)?.audioFiles)) {
    const data = await read(soundPath(info));
    if (data && data.size > 0) sounds.set(info.id, data);
  }
  return { json, sounds };
}

export async function readSong(folder: SongFolder): Promise<LoadedSong> {
  const json = await folder.read(PROJECT_JSON);
  if (!json) throw new Error('This folder has no project.json. Choose a song folder.');
  return readSongSounds(await json.text(), path => folder.read(path));
}
