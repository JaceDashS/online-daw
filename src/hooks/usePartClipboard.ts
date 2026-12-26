import { useCallback, useMemo } from 'react';
import { useUIState } from '../store/uiStore';
import { getProject, findMidiPartById } from '../store/projectState';
import { findAudioClip, getAudioClips } from '../store/actions/audioClipActions';
import { copyParts, cutParts, duplicateParts, pasteParts } from '../store/actions/clipboardActions';
import { getPpqn, getTimeSignature, secondsToTicksPure, ticksToSecondsPure } from '../utils/midiTickUtils';
import { getPlaybackTime } from '../utils/playbackTimeStore';
import { revealInTimeline } from '../utils/revealInTimeline';

/** 어레인지 화면의 파트 클립보드 동작. 새 파트는 선택하고 보이는 곳으로 스크롤한다. */
export function usePartClipboard() {
  const ui = useUIState();

  const show = useCallback((partIds: string[]) => {
    if (!partIds.length) return;
    ui.setSelectedClipIds(new Set(partIds));
    const project = getProject();
    const first = partIds.map(id => findMidiPartById(id) ?? findAudioClip(id)!).reduce((a, b) => (b.startTick < a.startTick ? b : a));
    const { startTime } = ticksToSecondsPure(first.startTick, 0, project.timing?.tempoMap ?? [],
      getTimeSignature(project), getPpqn(project));
    revealInTimeline(first.id, startTime, ui.pixelsPerSecond);
  }, [ui]);

  return useMemo(() => ({
    selectAll: () => ui.setSelectedClipIds(new Set(
      [...getProject().midiParts, ...getAudioClips()].map(item => item.id),
    )),
    copy: () => copyParts(ui.selectedClipIds),
    cut: () => {
      if (cutParts(ui.selectedClipIds)) ui.clearSelectedClipIds();
    },
    paste: () => {
      const project = getProject();
      const { startTick } = secondsToTicksPure(getPlaybackTime(), 0, project.timing?.tempoMap ?? [],
        getTimeSignature(project), getPpqn(project));
      show(pasteParts(startTick, ui.selectedTrackId));
    },
    duplicate: () => {
      const created = duplicateParts(ui.selectedClipIds);
      if (!created.length) return;
      show(created);
      ui.setDuplicateFlashActive(true);
      setTimeout(() => ui.setDuplicateFlashActive(false), 200);
    },
  }), [ui, show]);
}
