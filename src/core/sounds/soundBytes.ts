/**
 * 소리 데이터를 JavaScript 힙 밖에 둡니다.
 *
 * OPFS와 Web Locks가 있으면 페이지마다 폴더를 하나 쓰고, 닫힌 페이지의 폴더는 다음 시작에 지웁니다.
 * 없거나 쓰기에 실패하면 Blob으로 들고 있습니다. 큰 Blob은 브라우저가 디스크로 내보낼 수 있습니다.
 */
export interface SoundBytes {
  put(id: string, data: Blob): Promise<void>;
  get(id: string): Promise<Blob | null>;
  delete(id: string): Promise<void>;
}

export function createBlobSoundBytes(): SoundBytes {
  const blobs = new Map<string, Blob>();
  return {
    async put(id, data) { blobs.set(id, data); },
    async get(id) { return blobs.get(id) ?? null; },
    async delete(id) { blobs.delete(id); },
  };
}

const CACHE_FOLDER = 'sound-cache';
const LOCK_PREFIX = 'online-sequencer-sounds:';

export function createSoundBytes(pageId: string): SoundBytes {
  const storage = globalThis.navigator?.storage;
  const locks = globalThis.navigator?.locks;
  const blobs = createBlobSoundBytes();
  if (!storage?.getDirectory || !locks) return blobs;

  // 페이지가 살아 있는 동안 락을 들고 있어 다른 탭이 이 폴더를 지우지 않습니다.
  void locks.request(LOCK_PREFIX + pageId, () => new Promise<never>(() => {})).catch(() => {});
  const folder = (async () => {
    const cache = await (await storage.getDirectory()).getDirectoryHandle(CACHE_FOLDER, { create: true });
    const own = await cache.getDirectoryHandle(pageId, { create: true });
    void removeClosedPages(cache, locks, pageId);
    return own;
  })().catch(() => null);
  const inFiles = new Set<string>();

  return {
    async put(id, data) {
      const target = await folder;
      if (target) {
        try {
          const writable = await (await target.getFileHandle(id, { create: true })).createWritable();
          try {
            await writable.write(data);
            await writable.close();
          } catch (error) {
            await writable.abort().catch(() => {});
            throw error;
          }
          inFiles.add(id);
          await blobs.delete(id);
          return;
        } catch (error) {
          console.warn('[Sounds] Could not use private file storage', error);
          inFiles.delete(id);
        }
      }
      await blobs.put(id, data);
    },
    async get(id) {
      if (!inFiles.has(id)) return blobs.get(id);
      const target = await folder;
      return (await target!.getFileHandle(id)).getFile();
    },
    async delete(id) {
      await blobs.delete(id);
      if (!inFiles.delete(id)) return;
      await (await folder)?.removeEntry(id).catch(() => {});
    },
  };
}

async function removeClosedPages(cache: FileSystemDirectoryHandle, locks: LockManager, pageId: string): Promise<void> {
  try {
    const names: string[] = [];
    for await (const name of (cache as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
    for (const name of names) {
      if (name === pageId) continue;
      await locks.request(LOCK_PREFIX + name, { ifAvailable: true }, async (lock) => {
        if (lock) await cache.removeEntry(name, { recursive: true });
      });
    }
  } catch (error) {
    console.warn('[Sounds] Could not clean up private file storage', error);
  }
}
