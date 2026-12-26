/** 지금 프로젝트와 저장 내용 사이의 변환입니다. */
import { checkLoadableProject, setProject } from '../../store/projectState';
import type { Project } from '../../types/project';
import { exportProjectToMidiFile } from '../midi/MidiExporter';
import { getSound, holdSounds, listSounds, markSoundsSaved, restoreSound } from '../sounds/soundStore';
import { SONG_MIDI } from './names';
import type { LoadedSong, SongContent } from './songFolder';

/** 호출한 순간의 내용을 담습니다. 소리 데이터는 그 뒤에 읽습니다. */
export async function songContent(project: Project): Promise<SongContent> {
  const sounds = listSounds(project);
  const saved: Project = { ...project, midiFileName: SONG_MIDI };
  if (sounds.length > 0) saved.audioFiles = sounds;
  else delete saved.audioFiles;
  const json = JSON.stringify(saved, null, 2);
  const midi = new Uint8Array(exportProjectToMidiFile(project));
  return {
    json,
    midi,
    sounds: await Promise.all(sounds.map(async info => ({ info, data: await getSound(info.id) }))),
  };
}

/**
 * 읽은 곡으로 바꿉니다. 프로젝트가 열리지 않으면 아무것도 바꾸지 않고 던집니다.
 * isCurrent가 false가 되면 더 뒤에 시작한 불러오기에 양보합니다.
 */
export async function adoptSong(
  song: LoadedSong, project: Project, isCurrent: () => boolean, load: (project: Project) => void = setProject,
): Promise<boolean> {
  checkLoadableProject(structuredClone(project));
  // 아직 목록에 없는 소리이므로, 그 사이에 끝난 저장이 정리하지 않게 붙잡아 둡니다.
  const release = holdSounds();
  try {
    for (const [id, data] of song.sounds) await restoreSound(id, data);
    if (!isCurrent()) return false;
    load(project);
    markSoundsSaved(song.sounds.keys());
    return true;
  } finally {
    release();
  }
}
