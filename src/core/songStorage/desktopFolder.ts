/** Electron 메인 프로세스가 대화상자로 허용한 노래 폴더입니다. 렌더러는 경로 대신 ID를 씁니다. */
import type { ElectronAPI, SongFolderGrant } from '../../types/electron';
import { SongFolderError, type SongFolder } from './songFolder';

export type SongFolderAPI = NonNullable<ElectronAPI['songFolder']>;

function explain(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('SONG_FOLDER_GONE')) throw new SongFolderError('gone');
  if (/EACCES|EPERM|EROFS/.test(message)) throw new SongFolderError('permission');
  throw error;
}

export function desktopSongFolder(api: SongFolderAPI, grant: SongFolderGrant): SongFolder {
  return {
    name: grant.name,
    location: grant.path,
    async ensureWritable() {},
    size: path => api.size(grant.id, path).catch(explain),
    async read(path) {
      const bytes = await api.read(grant.id, path).catch(explain);
      return bytes && new Blob([bytes]);
    },
    write: async (path, data) => api.write(grant.id, path, await data.arrayBuffer()).catch(explain),
    remove: path => api.remove(grant.id, path).catch(explain),
  };
}
