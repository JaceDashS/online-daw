import { readSongRange, spanOfParts } from '../domain/songRange';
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
    const selected = project.midiParts.filter(part => ui.selectedClipIds.has(part.id));
    setSongRange(selected.length > 0
      ? spanOfParts(project, selected, false)
      : spanOfParts(project, project.midiParts, true));
  }
  ui.setLoopOn(true);
}

export function removeSongRange(ui: Pick<LoopUi, 'setLoopOn'>): void {
  ui.setLoopOn(false);
  setSongRange(null);
}
