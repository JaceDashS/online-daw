/** File System Access API로 고른 노래 폴더입니다. */
import { candidateName, MAX_NAME_ATTEMPTS } from './names';
import { SongFolderError, type SongFolder } from './songFolder';

type PermissionHandle = FileSystemDirectoryHandle & {
  queryPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
  keys(): AsyncIterable<string>;
};
type PickerWindow = Window & {
  showDirectoryPicker?(options: { mode: 'readwrite'; id?: string }): Promise<FileSystemDirectoryHandle>;
};

export const canPickFolders = () => typeof (window as PickerWindow).showDirectoryPicker === 'function';

/** 고르지 않고 닫으면 null */
async function pickDirectory(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await (window as PickerWindow).showDirectoryPicker!({ mode: 'readwrite', id: 'projects' });
  } catch (error) {
    if ((error as Error).name === 'AbortError') return null;
    if ((error as Error).name === 'NotAllowedError' || (error as Error).name === 'SecurityError') {
      throw new SongFolderError('permission');
    }
    throw error;
  }
}

const isMissing = (error: unknown) => (error as Error)?.name === 'NotFoundError';

function explain(error: unknown): never {
  if (isMissing(error)) throw new SongFolderError('gone');
  if ((error as Error)?.name === 'NotAllowedError') throw new SongFolderError('permission');
  throw error;
}

export function webSongFolder(handle: FileSystemDirectoryHandle): SongFolder {
  const locate = async (path: string, create: boolean) => {
    const parts = path.split('/');
    const name = parts.pop()!;
    let folder = handle;
    for (const part of parts) folder = await folder.getDirectoryHandle(part, { create });
    return { folder, name };
  };
  const find = async (path: string): Promise<File | null> => {
    try {
      const { folder, name } = await locate(path, false);
      return await (await folder.getFileHandle(name)).getFile();
    } catch (error) {
      if (isMissing(error)) return null;
      return explain(error);
    }
  };

  return {
    name: handle.name,
    location: handle.name,
    async ensureWritable() {
      const permission = handle as PermissionHandle;
      const options = { mode: 'readwrite' } as const;
      if (!permission.queryPermission || await permission.queryPermission(options) === 'granted') return;
      const answer = await permission.requestPermission?.(options).catch(() => 'denied');
      if (answer !== 'granted') throw new SongFolderError('permission');
    },
    size: async path => (await find(path))?.size ?? null,
    read: find,
    async write(path, data) {
      try {
        const { folder, name } = await locate(path, true);
        const file = await folder.getFileHandle(name, { create: true });
        // close()가 성공해야 원래 파일이 바뀝니다.
        const writable = await file.createWritable();
        try {
          await writable.write(data);
          await writable.close();
        } catch (error) {
          await writable.abort().catch(() => {});
          throw error;
        }
      } catch (error) {
        explain(error);
      }
    },
    async remove(path) {
      const { folder, name } = await locate(path, false);
      await folder.removeEntry(name);
    },
  };
}

async function isEmpty(folder: FileSystemDirectoryHandle): Promise<boolean> {
  for await (const name of (folder as PermissionHandle).keys()) {
    void name;
    return false;
  }
  return true;
}

/** 없거나 빈 폴더만 씁니다. 그 밖에는 번호를 붙인 새 이름을 씁니다. */
export async function createSongFolderIn(parent: FileSystemDirectoryHandle, name: string): Promise<SongFolder> {
  for (let index = 0; index < MAX_NAME_ATTEMPTS; index++) {
    const candidate = candidateName(name, index);
    try {
      const existing = await parent.getDirectoryHandle(candidate);
      if (await isEmpty(existing)) return webSongFolder(existing);
      continue;
    } catch (error) {
      // 같은 이름의 파일이 있습니다.
      if ((error as Error).name === 'TypeMismatchError') continue;
      if (!isMissing(error)) explain(error);
    }
    try {
      return webSongFolder(await parent.getDirectoryHandle(candidate, { create: true }));
    } catch (error) {
      explain(error);
    }
  }
  throw new Error('No free folder name was found. Choose another name.');
}

export async function pickNewWebSongFolder(name: string): Promise<SongFolder | null> {
  const parent = await pickDirectory();
  return parent && createSongFolderIn(parent, name);
}

export async function pickWebSongFolder(): Promise<SongFolder | null> {
  const handle = await pickDirectory();
  return handle && webSongFolder(handle);
}
