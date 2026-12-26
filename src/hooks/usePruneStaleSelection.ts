import { useEffect, useRef } from 'react';
import { subscribeToProjectChanges } from '../store/projectStore';
import { findMidiPartById, findTrackById } from '../store/projectState';
import { findAudioClip } from '../store/actions/audioClipActions';
import { useUIState } from '../store/uiStore';
import { getHoveredPartId, setHoveredPartId } from '../store/partHoverStore';

/**
 * 실행 취소나 협업 편집으로 사라진 트랙·파트를 가리키는 선택 상태를 정리한다.
 */
export const usePruneStaleSelection = (): void => {
  const ui = useUIState();
  const uiRef = useRef(ui);

  useEffect(() => {
    uiRef.current = ui;
  }, [ui]);

  useEffect(() => subscribeToProjectChanges((event) => {
    if (event.type === 'todos' || event.type === 'settings') return;
    const { selectedTrackId, selectedClipIds, editingPartId, setSelectedTrackId, setSelectedClipIds, setEditingPartId } = uiRef.current;
    if (selectedTrackId && selectedTrackId !== 'master' && !findTrackById(selectedTrackId)) {
      setSelectedTrackId(null);
    }
    if (selectedClipIds.size > 0) {
      const remaining = [...selectedClipIds].filter((id) => findMidiPartById(id) || findAudioClip(id));
      if (remaining.length !== selectedClipIds.size) setSelectedClipIds(new Set(remaining));
    }
    if (editingPartId && !findMidiPartById(editingPartId)) {
      setEditingPartId(null);
    }
    // 사라진 요소에는 mouseleave가 오지 않으므로 호버도 직접 지운다.
    const hoveredPartId = getHoveredPartId();
    if (hoveredPartId && !findMidiPartById(hoveredPartId)) {
      setHoveredPartId(null);
    }
  }), []);
};
