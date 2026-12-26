/** 플랫폼에 맞는 폴더 선택입니다. */
import type { SongFolder } from './songFolder';
import { desktopSongFolder } from './desktopFolder';
import { canPickFolders, pickNewWebSongFolder, pickWebSongFolder } from './webFolder';

export const supportsSongFolders = () => window.electronAPI ? !!window.electronAPI.songFolder : canPickFolders();

/** 자리를 고르게 하고 그 안에 새 노래 폴더를 만듭니다. 취소하면 null */
export async function pickNewSongFolder(name: string): Promise<SongFolder | null> {
  const api = window.electronAPI?.songFolder;
  if (!api) return pickNewWebSongFolder(name);
  const grant = await api.create(name);
  return grant && desktopSongFolder(api, grant);
}

/** 있는 노래 폴더를 고릅니다. 취소하면 null */
export async function pickSongFolder(): Promise<SongFolder | null> {
  const api = window.electronAPI?.songFolder;
  if (!api) return pickWebSongFolder();
  const grant = await api.open();
  return grant && desktopSongFolder(api, grant);
}
