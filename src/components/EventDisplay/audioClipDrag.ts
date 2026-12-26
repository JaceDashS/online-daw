/**
 * 조각을 끄는 동안의 미리보기와 놓을 때의 반영입니다. 다른 레인으로 옮긴 미리보기도 그려야 하므로
 * 레인 밖에 둡니다. 놓을 때 한 번만 반영해 실행 취소가 한 번입니다.
 */
import { newClipId, getAudioClips } from '../../store/actions/audioClipActions';
import { editAudioClips } from '../../store/actions/userEdits';
import { groupPartHistory } from '../../store/history/partHistory';
import { updateMultipleMidiParts } from '../../store/midiPartActions';
import { duplicateParts } from '../../store/actions/clipboardActions';
import { getProject } from '../../store/projectState';
import type { AudioClip } from '../../types/project';
import { draggedClips, moveDelta, type ClipDrag, type ClipDragMode } from './audioClipEdit';

/** 이만큼 움직이기 전에는 누르기입니다. */
const DRAG_THRESHOLD_PX = 3;
const DB_PER_PIXEL = 0.25;

export interface ClipPreview { clips: AudioClip[]; copy: boolean }

let preview: ClipPreview | null = null;
const listeners = new Set<() => void>();

export const getClipPreview = () => preview;
export const subscribeClipPreview = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const publish = (next: ClipPreview | null) => {
  preview = next;
  listeners.forEach(listener => listener());
};

export interface ClipDragStart {
  mode: ClipDragMode;
  clip: AudioClip;
  clientX: number;
  clientY: number;
  pixelsPerSecond: number;
  selectedIds: ReadonlySet<string>;
  snap: (seconds: number) => number;
  select: (ids: ReadonlySet<string>) => void;
}

export function startClipDrag(start: ClipDragStart): void {
  const { mode, clip, selectedIds } = start;
  const project = getProject();
  const others = mode === 'move' && selectedIds.has(clip.id)
    ? getAudioClips().filter(other => other.id !== clip.id && selectedIds.has(other.id)) : [];
  const drag: ClipDrag = {
    mode, clipId: clip.id, originals: [clip, ...others], deltaSeconds: 0, deltaDb: 0, trackId: clip.trackId,
    snap: start.snap,
  };
  let moved = false;

  const move = (event: MouseEvent) => {
    const dx = event.clientX - start.clientX;
    const dy = event.clientY - start.clientY;
    if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    moved = true;
    drag.deltaSeconds = dx / start.pixelsPerSecond;
    drag.deltaDb = -dy * DB_PER_PIXEL;
    const lane = document.elementsFromPoint(event.clientX, event.clientY)
      .map(element => element.closest<HTMLElement>('[data-lane-track-id]')).find(Boolean);
    drag.trackId = lane?.dataset.laneTrackId ?? drag.trackId;
    publish({ clips: draggedClips(project, drag), copy: mode === 'move' && (event.ctrlKey || event.metaKey) });
  };
  const finish = (commit: boolean, copy: boolean) => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    window.removeEventListener('blur', blur);
    window.removeEventListener('keydown', key, true);
    publish(null);
    // 끄는 동안 다른 곳에서 곡이 바뀌었으면 editAudioClips가 맞지 않는 변경을 버립니다.
    if (commit && moved) commitDrag(drag, copy, selectedIds, start.select);
  };
  const up = (event: MouseEvent) => finish(true, mode === 'move' && (event.ctrlKey || event.metaKey));
  const blur = () => finish(true, false);
  const key = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    finish(false, false);
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
  window.addEventListener('blur', blur);
  window.addEventListener('keydown', key, true);
}

function commitDrag(drag: ClipDrag, copy: boolean, selectedIds: ReadonlySet<string>, select: ClipDragStart['select']): void {
  const project = getProject();
  const next = draggedClips(project, drag);
  if (drag.mode !== 'move') {
    editAudioClips([{ before: drag.originals[0], after: next[0] }]);
    return;
  }
  const delta = moveDelta(project, drag);
  // 함께 고른 파트는 같은 tick만큼 옮기고 트랙은 그대로 둡니다.
  const parts = selectedIds.has(drag.clipId) ? project.midiParts.filter(part => selectedIds.has(part.id)) : [];
  const partDelta = Math.max(delta, -Math.min(Infinity, ...parts.map(part => part.startTick)));
  groupPartHistory(() => {
    if (copy) {
      const copies = next.map(clip => ({ ...clip, id: newClipId() }));
      editAudioClips(copies.map(clip => ({ before: null, after: clip })));
      let partCopies: string[] = [];
      if (parts.length) {
        partCopies = duplicateParts(parts.map(part => part.id));
        updateMultipleMidiParts(project.midiParts.filter(part => partCopies.includes(part.id)).map(part => ({
          partId: part.id,
          updates: { startTick: parts[partCopies.indexOf(part.id)].startTick + partDelta },
        })), true);
      }
      select(new Set([...copies.map(clip => clip.id), ...partCopies]));
      return;
    }
    if (parts.length && partDelta !== 0) {
      updateMultipleMidiParts(parts.map(part => ({ partId: part.id, updates: { startTick: part.startTick + partDelta } })));
    }
    editAudioClips(next.map((clip, index) => ({ before: drag.originals[index], after: clip })));
  });
}

/** 파트를 끌어 놓을 때 함께 고른 조각도 같은 tick만큼 옮기거나 복사합니다. */
export function moveSelectedClips(selectedIds: ReadonlySet<string>, deltaTicks: number, copy: boolean): string[] {
  const clips = getAudioClips().filter(clip => selectedIds.has(clip.id));
  const next = clips.map(clip => ({
    ...clip, id: copy ? newClipId() : clip.id, startTick: Math.max(0, clip.startTick + deltaTicks),
  }));
  editAudioClips(next.map((clip, index) => ({ before: copy ? null : clips[index], after: clip })));
  return next.map(clip => clip.id);
}
