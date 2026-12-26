import { readSongRange, spanOfParts } from '../domain/songRange';
import { clipSpan } from '../domain/audio/audioClips';
import { getProject } from './projectState';
import { setSongRange } from './projectActions';

interface LoopUi {
  isLoopOn: boolean;
  setLoopOn: (on: boolean) => void;
  selectedClipIds: ReadonlySet<string>;
}

/** 반복을 켜고 끕니다. 범위가 없으면 선택한 파트, 선택이 없으면 곡 전체를 마디 단위로 감쌉니다. */
export function toggleLoop(ui: LoopUi): void {
  if (ui.isLoopOn) {
    ui.setLoopOn(false);
    return;
  }
  const project = getProject();
  if (!readSongRange(project)) {
    const clips = project.audioClips ?? [];
    const spans = (items: Array<{ id: string }>) => [
      ...project.midiParts.filter(part => items.includes(part)),
      ...clips.filter(clip => items.includes(clip)).map(clip => clipSpan(project, clip)),
    ];
    const all = [...project.midiParts, ...clips];
    const selected = all.filter(item => ui.selectedClipIds.has(item.id));
    setSongRange(selected.length > 0
      ? spanOfParts(project, spans(selected), false)
      : spanOfParts(project, spans(all), true));
  }
  ui.setLoopOn(true);
}

export function removeSongRange(ui: Pick<LoopUi, 'setLoopOn'>): void {
  ui.setLoopOn(false);
  setSongRange(null);
}
