import { ownsKeyboard } from '../utils/keyboardScope';
import type { PartTimeMapper } from '../domain/timing/partTimeMapper';
import { useEffect } from 'react';
import { getProject, getMidiPartNotes, removeMultipleNotesFromMidiPart, updateMultipleNotesInMidiPart, clampNoteGroupOffset, undoMidiPart, redoMidiPart, mergeNotes, } from '../store/projectStore';
import {
  audibleNoteIndices, copyNotes, cutNotes, duplicateNotes, pasteNotes, skippedNotesMessage, type NoteInsert,
} from '../store/actions/clipboardActions';
import { getPlaybackTime } from '../utils/playbackTimeStore';
import { showWarning } from '../utils/toastStore';
import { isSplitByKey3Mode, useUIState } from '../store/uiStore';
import { getPpqn } from '../utils/midiTickUtils';
import { setDrawTool } from '../store/noteToolStore';
import type { AudioEngine } from '../core/audio/AudioEngine';
import type { MidiNote } from '../types/project';

type UIStateType = ReturnType<typeof useUIState>;

/**
 * useMidiEditorKeyboardShortcuts 훅 Props
 */
export interface UseMidiEditorKeyboardShortcutsProps {
  mapper: PartTimeMapper;
  /** 편집할 MIDI 파트의 ID */
  partId: string;
  /** 선택된 노트 인덱스 Set */
  selectedNotes: Set<number>;
  /** 선택된 노트 설정 함수 */
  setSelectedNotes: (notes: Set<number>) => void;
  /** 타임 시그니처 [beatsPerMeasure, beatUnit] */
  timeSignature: [number, number];
  /** 벨로시티 탭 선택 상태 */
  velocityTabSelection: 'velocity' | 'sustain';
  /** 선택된 서스테인 범위 인덱스 */
  selectedSustainRange: Set<number>;
  /** 서스테인 범위 배열 */
  sustainRanges: Array<{ startTick: number; endTick: number }>;
  /** UI 상태 및 액션 */
  ui: UIStateType;
  /** 에디터 닫기 콜백 */
  onClose: () => void;
  /** 서스테인 컨트롤 변경 업데이트 함수 */
  updateSustainControlChanges: (ranges: Array<{ startTick: number; endTick: number }>, selectedIndices?: Set<number> | null) => void;
  /** 파트 노트 설정 함수 */
  setPartNotes: (notes: MidiNote[] | ((prev: MidiNote[]) => MidiNote[])) => void;
  /** 피치 클램핑 함수 */
  clampPianoPitch: (pitch: number) => number;
  /** AudioEngine ref */
  audioEngineRef: React.RefObject<AudioEngine | null>;
  /** 마지막 재생 피치 추적 ref */
  lastPreviewedPitchesRef: React.MutableRefObject<Map<number, number>>;
  /** Split 미리보기 X 좌표 설정 함수 */
  setSplitPreviewX: (x: number | null) => void;
  /** Split 미리보기 노트 인덱스 설정 함수 */
  setSplitPreviewNoteIndex: (index: number | null) => void;
  /** 빨간색 테마 활성화 여부 설정 함수 */
  setIsRedThemeActive?: (active: boolean) => void;
  /** 현재 빨간색 테마 활성화 상태 */
  isRedThemeActive?: boolean;
  /** 파트의 절대 시작 시간 (마디 기준 퀀타이즈용) */
  partStartTime: number;
  /** BPM */
  bpm: number;
  /** 선택된 서스테인 범위 설정 함수 */
  setSelectedSustainRange: (indices: Set<number>) => void;
  /** 붙여 넣거나 복제한 노트가 보이도록 스크롤한다 */
  revealNotes: (notes: MidiNote[]) => void;
  /** 재생 위치가 파트 밖일 때 붙여 넣을, 보이는 영역의 시작 tick */
  visibleStartTick: () => number;
}

/**
 * MIDI 에디터 키보드 단축키 핸들러 훅
 * Phase 7.9.1: 키보드 단축키 핸들러를 훅으로 추출
 */
export const useMidiEditorKeyboardShortcuts = ({
  mapper,
  partId,
  selectedNotes,
  setSelectedNotes,
  timeSignature,
  velocityTabSelection,
  selectedSustainRange,
  sustainRanges,
  ui,
  onClose,
  updateSustainControlChanges,
  setPartNotes,
  clampPianoPitch,
  audioEngineRef,
  lastPreviewedPitchesRef,
  setSplitPreviewX,
  setSplitPreviewNoteIndex,
  setIsRedThemeActive,
  isRedThemeActive = false,
  partStartTime,
  bpm,
  setSelectedSustainRange,
  revealNotes,
  visibleStartTick,
}: UseMidiEditorKeyboardShortcutsProps) => {
  useEffect(() => {
    /** 새로 추가한 노트를 선택해 보여 주고, 들어가지 못한 수를 알린다. */
    const showInserted = ({ indices, notes, skipped }: NoteInsert) => {
      if (skipped) showWarning(skippedNotesMessage(skipped));
      if (!indices.length) return false;
      setPartNotes(getMidiPartNotes(partId));
      setSelectedNotes(new Set(indices));
      setSelectedSustainRange(new Set());
      revealNotes(notes);
      return true;
    };

    const handleClipboardKey = (key: string) => {
      if (key === 'a') {
        setSelectedSustainRange(new Set());
        setSelectedNotes(new Set(audibleNoteIndices(partId)));
      } else if (key === 'c') {
        copyNotes(partId, selectedNotes);
      } else if (key === 'x') {
        if (!cutNotes(partId, selectedNotes)) return;
        setPartNotes(getMidiPartNotes(partId));
        setSelectedNotes(new Set());
      } else {
        const part = getProject().midiParts.find(p => p.id === partId);
        if (!part) return;
        const playhead = mapper.localToTick(getPlaybackTime() - mapper.partStartSeconds);
        showInserted(pasteNotes(partId,
          playhead >= 0 && playhead < part.durationTicks ? playhead : visibleStartTick()));
      }
    };

    const handleKeyPress = (e: KeyboardEvent) => {
      // 입력 필드, 버튼, select 등에 포커스가 있으면 키보드 이벤트 무시
      if (!(e.target instanceof HTMLElement)) return;
      const target = e.target;
      if (ownsKeyboard(target)) return;
      
      // 클립보드 단축키는 버튼에 포커스가 있어도 동작하고, 글자 입력에는 손대지 않는다.
      const typing = (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range')
        || target.tagName === 'TEXTAREA' || target.isContentEditable;
      const key = e.key.toLowerCase();
      if (!typing && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && ['a', 'c', 'x', 'v'].includes(key)) {
        if ((key === 'c' || key === 'x') && window.getSelection()?.toString()) return;
        e.preventDefault();
        e.stopPropagation();
        handleClipboardKey(key);
        return;
      }

      // 입력 필드, textarea, select, contentEditable에 포커스가 있으면 무시
      // Delete/Backspace 키는 서스테인 범위가 선택되어 있을 때는 BUTTON에서도 처리
      const isDeleteKey = e.key === 'Delete' || e.key === 'Backspace';
      const shouldAllowDeleteOnButton = isDeleteKey && velocityTabSelection === 'sustain' && selectedSustainRange.size > 0;
      
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable ||
        (target.tagName === 'BUTTON' && !shouldAllowDeleteOnButton)
      ) {
        return;
      }

      // Ctrl+Z: Undo (현재 클립의 노트 편집 히스토리만 사용)
      // 미디 에디터가 열려있을 때는 노트 편집 언두만 처리하고 이벤트 전파 중단
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        undoMidiPart(partId);
        setPartNotes(getMidiPartNotes(partId));
        return;
      }

      // Ctrl+Y 또는 Ctrl+Shift+Z: Redo (현재 클립의 노트 편집 히스토리만 사용)
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault();
        e.stopPropagation();
        redoMidiPart(partId);
        setPartNotes(getMidiPartNotes(partId));
        return;
      }

      // Ctrl+D: 선택된 노트 복제 또는 서스테인 페달 복제
      if ((e.ctrlKey || e.metaKey) && (e.key === 'd' || e.key === 'D')) {
        e.preventDefault();
        e.stopPropagation();
        
        // 서스테인 탭에서 서스테인 페달 복제
        if (velocityTabSelection === 'sustain' && selectedSustainRange.size > 0) {
          const project = getProject();
          const part = project.midiParts.find(p => p.id === partId);
          if (!part) return;
          
          const selectedIndices = Array.from(selectedSustainRange)
            .filter(index => index >= 0 && index < sustainRanges.length)
            .sort((a, b) => a - b);
          
          if (selectedIndices.length === 0) return;
          
          // 선택된 범위들을 복제하여 각 범위가 끝나는 지점에 생성
          const clonedRanges: Array<{ startTick: number; endTick: number }> = [];
          const newSelectedIndices: number[] = [];
          
          // 범위를 추가하기 전에 현재 범위 개수를 저장
          const currentRangeCount = sustainRanges.length;
          
          selectedIndices.forEach((rangeIndex) => {
            const originalRange = sustainRanges[rangeIndex];
            if (!originalRange) return;
            
            const originalStartTick = originalRange.startTick;
            const originalEndTick = originalRange.endTick;
            const rangeDuration = originalEndTick - originalStartTick;
            
            // 범위가 끝나는 지점 계산: endTick
            const clonedStartTick = originalEndTick;
            const clonedEndTick = clonedStartTick + rangeDuration;
            
            // 파트 범위 내에 있는지 확인
            if (clonedEndTick <= part.durationTicks) {
              clonedRanges.push({
                startTick: clonedStartTick,
                endTick: clonedEndTick,
              });
            }
          });
          
          // 복제된 범위들을 추가
          if (clonedRanges.length > 0) {
            const nextRanges = [...sustainRanges, ...clonedRanges];
            
            // 복제된 범위들을 선택 상태로 설정 (추가된 범위들의 인덱스 계산)
            const clonedRangeStartIndex = currentRangeCount;
            for (let i = 0; i < clonedRanges.length; i++) {
              newSelectedIndices.push(clonedRangeStartIndex + i);
            }
            
            updateSustainControlChanges(nextRanges, new Set(newSelectedIndices));
            setSelectedNotes(new Set()); // Clear note selection
          }
          
          return;
        }
        
        // 노트 복제 (선택한 묶음의 끝 뒤에 생성)
        const inserted = duplicateNotes(partId, selectedNotes);
        if (showInserted(inserted)) {
          // 복제 플래시 효과
          ui.setDuplicateFlashActive(true);
          setTimeout(() => {
            ui.setDuplicateFlashActive(false);
          }, 200);

          // 첫 번째 복제된 노트 사운드 피드백
          const project = getProject();
          const trackId = project.midiParts.find(p => p.id === partId)?.trackId;
          const instrument = project.tracks.find(t => t.id === trackId)?.instrument || 'piano';
          const [first] = inserted.notes;
          void audioEngineRef.current?.previewNote(first.note, first.velocity ?? 100, instrument);
        }
        return;
      }

      // 4번 키: mergeByKey4 모드 토글
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '4' || e.key === 'Digit4')) {
        e.preventDefault();
        e.stopPropagation();
        setDrawTool(false);
        ui.toggleMerge();
        return;
      }

      // 1번 키: splitByKey3 및 mergeByKey4 모드 비활성화
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '1' || e.key === 'Digit1')) {
        e.preventDefault();
        e.stopPropagation();
        setDrawTool(false);
        if (isSplitByKey3Mode(ui.cursorMode)) {
          ui.setCursorMode(null);
          setSplitPreviewX(null);
          setSplitPreviewNoteIndex(null);
        } else if (ui.cursorMode === 'mergeByKey4') {
          ui.setCursorMode(null);
        }
        return;
      }

      // Enter 키: 선택된 노트들 merge
      if (e.key === 'Enter') {
        if (selectedNotes.size >= 2) {
          e.preventDefault();
          e.stopPropagation();
          const noteIndices = Array.from(selectedNotes).sort((a, b) => a - b);
          const result = mergeNotes(partId, noteIndices);
          if (result) {
            setPartNotes(getMidiPartNotes(partId));
            setSelectedNotes(new Set([result.mergedNoteIndex]));
          }
          return;
        }
      }
      
      if (e.key === 'Escape') {
        e.preventDefault();
        if (velocityTabSelection === 'sustain' && selectedSustainRange.size > 0) {
          updateSustainControlChanges(sustainRanges, new Set());
          setSelectedNotes(new Set());
          return;
        }
        // 선택 해제 또는 에디터 닫기
        if (selectedNotes.size > 0) {
          setSelectedNotes(new Set());
        } else {
          onClose();
        }
      }
      
      // Delete/Backspace: 선택된 노트 삭제 또는 서스테인 삭제
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        
        // 서스테인이 선택되어 있으면 서스테인 삭제
        if (selectedSustainRange.size > 0) {
          // 선택된 모든 서스테인 범위 삭제
          const indicesToDelete = Array.from(selectedSustainRange);
          const nextRanges = sustainRanges.filter((_, index) => !indicesToDelete.includes(index));
          
          updateSustainControlChanges(nextRanges, new Set());
          setSelectedNotes(new Set());
          e.stopImmediatePropagation(); // 다른 핸들러 실행 완전 차단
          return;
        }
        
        // 노트가 선택되어 있으면 노트 삭제
        if (selectedNotes.size > 0) {
          // 선택된 노트가 있으면 노트 삭제 (하나의 히스토리 액션으로 처리)
          const currentNotes = getMidiPartNotes(partId);
          const noteIndicesToDelete = Array.from(selectedNotes)
            .filter(index => index >= 0 && index < currentNotes.length)
            .sort((a, b) => b - a); // 역순 정렬
          
          if (noteIndicesToDelete.length > 0) {
            // 여러 노트를 한 번에 삭제하여 하나의 히스토리 액션으로 기록
            removeMultipleNotesFromMidiPart(partId, noteIndicesToDelete);
            setPartNotes(getMidiPartNotes(partId));
            setSelectedNotes(new Set());
          }
          return;
        }
        
        // 선택된 항목이 없으면 이벤트 전파는 중지 (에디터가 닫히는 것을 방지)
        return;
      }
      
      if (selectedNotes.size > 0 && (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown'
      )) {
        e.preventDefault();
        const project = getProject();
        const part = project.midiParts.find(p => p.id === partId);
        if (!part) return;

        const currentNotes = getMidiPartNotes(partId);
        const ticksPerQuarter = getPpqn(project);
        const beatUnit = timeSignature[1];
        const ticksPerBeat = Math.round(ticksPerQuarter * (4 / beatUnit));
        const deltaTick = e.key === 'ArrowLeft'
          ? -ticksPerBeat
          : e.key === 'ArrowRight'
            ? ticksPerBeat
            : 0;
        const deltaPitch = e.key === 'ArrowUp'
          ? 1   // 위로 올리면 피치 증가 (높은 음)
          : e.key === 'ArrowDown'
            ? -1  // 아래로 내리면 피치 감소 (낮은 음)
            : 0;

        const indices = Array.from(selectedNotes).filter(index => index < currentNotes.length);
        const offset = clampNoteGroupOffset(
          indices.map(index => currentNotes[index]), deltaTick, deltaPitch, part.durationTicks);
        const updates = indices.map(index => {
          const note = currentNotes[index];
          return { noteIndex: index, changes: { startTick: note.startTick + offset.deltaTick, note: note.note + offset.deltaPitch } };
        });

        // 피치가 변경된 경우 소리 피드백 (드래그 로직과 동일하게 이전 소리 중지)
        if (offset.deltaPitch !== 0 && audioEngineRef.current) {
          const instrument = project.tracks.find(t => t.id === part.trackId)?.instrument || 'piano';
          for (const { noteIndex, changes } of updates) {
            const lastPitch = lastPreviewedPitchesRef.current.get(noteIndex);
            if (changes.note === lastPitch) continue;
            // 이전 피치의 소리 중지
            if (lastPitch !== undefined) audioEngineRef.current.stopPreview(lastPitch);
            void audioEngineRef.current.previewNote(changes.note, currentNotes[noteIndex].velocity ?? 100, instrument);
            lastPreviewedPitchesRef.current.set(noteIndex, changes.note);
          }
        }

        updateMultipleNotesInMidiPart(partId, updates);
        setPartNotes(getMidiPartNotes(partId));
        return;
      }

      // Ctrl+Q: 선택된 노트 또는 서스테인 퀀타이즈 (글로벌 마디 기준)
      if ((e.ctrlKey || e.metaKey) && (e.key === 'q' || e.key === 'Q')) {
        e.preventDefault();
        e.stopPropagation();
        
        // 서스테인 탭에서 서스테인 퀀타이즈
        if (velocityTabSelection === 'sustain' && selectedSustainRange.size > 0) {
          const project = getProject();
          const part = project.midiParts.find(p => p.id === partId);
          if (!part) return;
          
          const selectedIndices = Array.from(selectedSustainRange)
            .filter(index => index >= 0 && index < sustainRanges.length)
            .sort((a, b) => a - b);
          
          if (selectedIndices.length === 0) return;
          
          const quantizedRanges = sustainRanges.map((range, index) => {
            if (!selectedIndices.includes(index)) {
              return range;
            }
            
            const newStartTick = Math.max(0, mapper.snapTick(range.startTick));
            const newEndTick = Math.max(newStartTick, mapper.snapTick(range.endTick));
            
            return {
              ...range,
              startTick: newStartTick,
              endTick: newEndTick,
            };
          });
          
          updateSustainControlChanges(quantizedRanges, selectedSustainRange);
          return;
        }
        
        // 노트 탭에서 노트 퀀타이즈
        if (selectedNotes.size > 0) {
          const project = getProject();
          const part = project.midiParts.find(p => p.id === partId);
          if (!part) return;
          
          
          const currentNotes = getMidiPartNotes(partId);
          const notesToQuantize = Array.from(selectedNotes)
            .filter(index => index < currentNotes.length)
            .map(index => ({ index, note: currentNotes[index] }));
          
          updateMultipleNotesInMidiPart(partId, notesToQuantize.map(({ index, note }) => {
            let startTick = Math.max(0, mapper.snapTick(note.startTick));
            // 파트 끝으로 올림되면 노트가 통째로 사라지므로 파트 안에 남긴다.
            if (startTick >= part.durationTicks) startTick = Math.max(0, part.durationTicks - note.durationTicks);
            return { noteIndex: index, changes: { startTick } };
          }));
          setPartNotes(getMidiPartNotes(partId));
          setSelectedSustainRange(new Set()); // Clear sustain selection
        }
      }

      // V key: activate velocity color mode while held.
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'v' || e.key === 'V')) {
        if (e.repeat) return;
        
        if (selectedNotes.size > 0 && setIsRedThemeActive) {
          e.preventDefault();
          e.stopPropagation();
          setIsRedThemeActive(true);
        }
        return;
      }

    };

    const handleKeyUp = (e: KeyboardEvent) => {
      // 입력 필드, 버튼, select 등에 포커스가 있으면 키보드 이벤트 무시
      if (!(e.target instanceof HTMLElement)) return;
      const target = e.target;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'BUTTON' ||
        target.isContentEditable
      ) {
        return;
      }

      if (e.key === 'v' || e.key === 'V') {
        if (setIsRedThemeActive) {
          e.preventDefault();
          e.stopPropagation();
          setIsRedThemeActive(false);
        }
        return;
      }
    };

    // capture phase에서 등록하여 다른 핸들러보다 먼저 실행되도록 함
    window.addEventListener('keydown', handleKeyPress, true);
    window.addEventListener('keyup', handleKeyUp, true);
    return () => {
      window.removeEventListener('keydown', handleKeyPress, true);
      window.removeEventListener('keyup', handleKeyUp, true);
    };
  }, [mapper, partId, selectedNotes, timeSignature, velocityTabSelection, selectedSustainRange, sustainRanges, ui, onClose, updateSustainControlChanges, setPartNotes, clampPianoPitch, audioEngineRef, lastPreviewedPitchesRef, setSplitPreviewX, setSplitPreviewNoteIndex, setSelectedNotes, setIsRedThemeActive, isRedThemeActive, bpm, partStartTime, setSelectedSustainRange, revealNotes, visibleStartTick]);
};
