/**
 * 사용자가 대화상자로 고른 노래 폴더만 읽고 씁니다.
 * 렌더러에는 경로 대신 ID를 주고, 파일 경로는 정해진 이름만 받습니다.
 */
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { atomicWriteFile } from './atomicWrite.js';
import { candidateName, isSongPath, MAX_NAME_ATTEMPTS, songFolderName } from './songNames.js';

export interface SongFolderGrant {
  id: string;
  name: string;
  path: string;
}

async function info(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function createSongFolders() {
  const allowed = new Map<string, string>();

  const allow = (path: string): SongFolderGrant => {
    const id = randomUUID();
    allowed.set(id, path);
    return { id, name: basename(path), path };
  };

  /** 링크를 따라 폴더 밖으로 나가지 않도록 audio 폴더와 대상 파일의 링크를 거절합니다. */
  const resolve = async (id: string, file: unknown, createParent = false) => {
    const folder = allowed.get(id);
    if (!folder) throw new Error('This folder was not chosen in a dialog');
    if (!isSongPath(file)) throw new Error('Invalid file name');
    if (!(await info(folder))?.isDirectory()) throw new Error('SONG_FOLDER_GONE');
    const parts = file.split('/');
    if (parts.length === 2) {
      const audio = join(folder, parts[0]);
      let stats = await info(audio);
      if (!stats && createParent) {
        await mkdir(audio);
        stats = await info(audio);
      }
      if (stats && !stats.isDirectory()) throw new Error('The audio folder is not a folder');
    }
    const target = join(folder, ...parts);
    const stats = await info(target);
    if (stats && !stats.isFile()) throw new Error('The destination is not a regular file');
    return { target, stats };
  };

  return {
    allow,
    /** 고른 자리 안에 새 폴더를 만듭니다. 비어 있지 않은 폴더는 건너뜁니다. */
    async create(parent: string, name: unknown): Promise<SongFolderGrant> {
      const safe = songFolderName(typeof name === 'string' ? name : '');
      for (let index = 0; index < MAX_NAME_ATTEMPTS; index++) {
        const path = join(parent, candidateName(safe, index));
        const stats = await info(path);
        if (!stats) await mkdir(path);
        else if (!stats.isDirectory() || (await readdir(path)).length > 0) continue;
        return allow(path);
      }
      throw new Error('No free folder name was found');
    },
    async size(id: string, file: unknown): Promise<number | null> {
      return (await resolve(id, file)).stats?.size ?? null;
    },
    async read(id: string, file: unknown): Promise<Uint8Array | null> {
      const { target, stats } = await resolve(id, file);
      return stats ? readFile(target) : null;
    },
    async write(id: string, file: unknown, data: ArrayBuffer): Promise<void> {
      const { target } = await resolve(id, file, true);
      await atomicWriteFile(target, new Uint8Array(data));
    },
    async remove(id: string, file: unknown): Promise<void> {
      const { target, stats } = await resolve(id, file);
      if (stats) await unlink(target);
    },
  };
}
