/** 노래 폴더와 같은 내용의 ZIP입니다. */
import { PROJECT_JSON, SONG_MIDI } from './names';
import { readSongSounds, type LoadedSong, type SongContent } from './songFolder';
import { openZip, writeZip, type ZipLimits } from './zip';

const MAX_JSON_BYTES = 64 * 1024 * 1024;

export function zipSong(name: string, { json, midi, sounds }: SongContent): Promise<Blob> {
  return writeZip([
    { name: `${name}/${PROJECT_JSON}`, data: new Blob([json]) },
    { name: `${name}/${SONG_MIDI}`, data: new Blob([midi]) },
    ...sounds.flatMap(({ info, data }) => data ? [{ name: `${name}/audio/${info.file}`, data }] : []),
  ]);
}

/** project.json은 맨 위나 폴더 하나 안에 있어야 합니다. macOS가 넣는 __MACOSX는 보지 않습니다. */
export async function openSongZip(source: Blob, limits?: ZipLimits): Promise<LoadedSong> {
  const zip = await openZip(source, limits);
  const found = zip.names.filter(name => !name.startsWith('__MACOSX/')
    && /^([^/]+\/)?project\.json$/.test(name));
  if (found.length !== 1) throw new Error('This zip file does not hold one project.');
  const folder = found[0].slice(0, -PROJECT_JSON.length);
  const json = (await zip.read(found[0]))!;
  if (json.size > MAX_JSON_BYTES) throw new Error('This zip file is too large to open.');
  return readSongSounds(await json.text(), path => zip.read(folder + path));
}
