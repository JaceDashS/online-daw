import type { PartTimeMapper } from '../../domain/timing/partTimeMapper';
import React from 'react';
import type { MidiNote } from '../../types/project';
import { selectProject } from '../../store/selectors';
import { MIDI_EDITOR_CONSTANTS } from '../../constants/ui';
import { findLaneByPitch } from './MidiEditorCalculations';
import type { DrawingNote } from './MidiEditorTypes';
import styles from './MidiEditor.module.css';

/**
 * 레인 위치 정보
 */
export interface LanePosition {
  index: number;
  top: number;
  height: number;
  isBlackKey: boolean;
}

/**
 * 노트 표시 정보
 */
export interface NoteDisplayInfo {
  note: MidiNote;
  index: number;
  startTime: number;
  duration: number;
}

/**
 * NoteLayer 컴포넌트 Props
 * Phase 7.3: 노트 렌더링 로직 분리
 */
export interface NoteLayerProps {
  mapper: PartTimeMapper;
  /** 표시할 노트 정보 배열 */
  visibleNotes: NoteDisplayInfo[];
  /** 파트 ID */
  partId: string;
  /** 초당 픽셀 수 (줌 레벨) */
  pixelsPerSecond: number;
  /** 파트 지속 시간 (초) */
  partDuration: number;
  /** BPM */
  bpm: number;
  /** 타임 시그니처 */
  timeSignature: [number, number];
  /** PPQN (Pulses Per Quarter Note) */
  /** 템포 맵 */
  /** 레인 위치 배열 */
  lanes: LanePosition[];
  /** 선택된 노트 인덱스 Set */
  selectedNotes: Set<number>;
  /** 드래그 중인지 여부 */
  isDragging: boolean;
  /** 드래그 시작 노트들 */
  dragStartNotes: Array<{ index: number; note: MidiNote }>;
  /** 드래그 오프셋 */
  dragOffset: { time: number; pitch: number };
  /** Ctrl 키가 드래그 중에 눌려있는지 여부 */
  isCtrlPressedDuringDrag: boolean;
  /** 리사이즈 중인 노트 인덱스 */
  resizingNoteIndex: number;
  /** 리사이즈 미리보기 */
  resizePreview: { startTick: number; durationTicks: number } | null;
  /** 호버된 리사이즈 핸들 인덱스 */
  hoveredResizeHandle: number | null;
  /** 그리기 중인 노트 */
  drawingNote: DrawingNote | null;
  /** 그리기 중인지 여부 */
  isDrawing: boolean;
  /** Split 미리보기 X 좌표 */
  splitPreviewX: number | null;
  /** Split 미리보기 노트 인덱스 */
  splitPreviewNoteIndex: number | null;
  /** 커서 모드 */
  cursorMode: 'splitByKey3Normal' | 'splitByKey3Quantized' | 'splitByAltNormal' | 'splitByAltQuantized' | 'mergeByKey4' | null;
  /** 벨로시티 색상 계산 함수 */
  getVelocityColor: (velocity: number, isBlackKey: boolean) => string;
  /** 벨로시티 테두리 색상 계산 함수 */
  getVelocityBorderColor: (velocity: number, isBlackKey: boolean) => string;
  /** Split 모드 확인 함수 */
  isSplitMode: (mode: 'splitByKey3Normal' | 'splitByKey3Quantized' | 'splitByAltNormal' | 'splitByAltQuantized' | 'mergeByKey4' | null) => boolean;
  /** 빨간색 테마 활성화 여부 (v 키로 토글, 선택된 노트에 적용) */
  isRedThemeActive?: boolean;
}

/**
 * NoteLayer 컴포넌트
 * Phase 7.3: MidiEditor의 노트 렌더링 로직을 담당하는 컴포넌트
 */
export const NoteLayer: React.FC<NoteLayerProps> = ({
  mapper,
  visibleNotes,
  partId,
  pixelsPerSecond,
  partDuration,
  lanes,
  selectedNotes,
  isDragging,
  dragStartNotes,
  dragOffset,
  isCtrlPressedDuringDrag,
  resizingNoteIndex,
  resizePreview,
  hoveredResizeHandle,
  drawingNote,
  isDrawing,
  splitPreviewX,
  splitPreviewNoteIndex,
  cursorMode,
  getVelocityColor,
  getVelocityBorderColor,
  isSplitMode,
  isRedThemeActive = false,
}) => {
  // 같은 시작/음높이/길이를 가진 노트(예: 다른 채널의 유니즌, 제자리 복제)가 같은 key를 갖지 않도록
  // 렌더링 순서대로 중복 횟수를 붙인다. 중복이 아닌 노트의 key는 그대로 유지된다.
  const timeOffsetTicks = dragStartNotes.length ? mapper.tickDelta(dragStartNotes[0].note.startTick, dragOffset.time) : 0;
  const noteKeyCounts = new Map<string, number>();
  // 선택이 많으면 노트마다 드래그 목록을 훑는 비용이 커지므로 인덱스를 먼저 모은다.
  const draggedIndices = new Set(isDragging ? dragStartNotes.map(dn => dn.index) : []);
  return (
    <>
      {/* 미디 노트 렌더링 */}
      {visibleNotes.map(({ note, index, startTime: noteStartTime, duration: noteDuration }) => {
        const noteEndTime = noteStartTime + noteDuration;

        if (noteEndTime <= 0 || noteStartTime >= partDuration) {
          return null;
        }

        const clippedStartTime = Math.max(0, noteStartTime);
        const clippedEndTime = Math.min(partDuration, noteEndTime);
        const clippedDuration = clippedEndTime - clippedStartTime;

        if (clippedDuration <= 0) {
          return null;
        }

        const isDragged = draggedIndices.has(index);
        const isResized = resizingNoteIndex === index;
        
        // 복제 모드일 때는 원본 노트는 그 자리에 표시 (드래그 오프셋 적용 안함)
        const isDuplicateMode = isDragged && isCtrlPressedDuringDrag;
        // 드래그 오프셋 적용 (복제 모드가 아닐 때만)
        const moved = isDragged && !isDuplicateMode
          ? mapper.rangeToLocal(Math.max(0, note.startTick + timeOffsetTicks), note.durationTicks) : null;
        const displayStartTime = moved?.startTime ?? clippedStartTime;
        const displayPitch = isDragged && !isDuplicateMode ? note.note + dragOffset.pitch : note.note;
        
        // 리사이즈 미리보기 적용
        let displayStartTimeForResize = displayStartTime;
        let displayDuration = moved?.duration ?? clippedDuration;
        if (isResized && resizePreview) {
          const { startTime: previewStartTime, duration: previewDuration } = mapper.rangeToLocal(resizePreview.startTick, resizePreview.durationTicks);
          displayStartTimeForResize = previewStartTime;
          displayDuration = previewDuration;
        }
        
        const noteX = displayStartTimeForResize * pixelsPerSecond;
        const noteWidth = displayDuration * pixelsPerSecond;
        
        const lane = findLaneByPitch(lanes, displayPitch);
        
        if (!lane) return null;
        
        const noteY = lane.top;
        const noteHeight = lane.height;
        const isBlackKey = lane.isBlackKey;
        const isSelected = selectedNotes.has(index);
        
        // 고유 key 생성
        const baseKey = `${note.startTick}-${note.note}-${note.durationTicks}`;
        const duplicateCount = noteKeyCounts.get(baseKey) ?? 0;
        noteKeyCounts.set(baseKey, duplicateCount + 1);
        const uniqueKey = duplicateCount === 0 ? baseKey : `${baseKey}#${duplicateCount}`;
        
        // 벨로시티 값 (기본값 100)
        const velocity = note.velocity ?? 100;
        
        // 벨로시티에 따른 색상 (선택된 노트는 더 어둡게)
        let noteColor: string;
        let borderColor: string;
        
        if (isSelected) {
          // 빨간색 테마가 활성화되어 있으면 주황색으로 표시 (더 부드러운 색상)
          if (isRedThemeActive) {
            if (isBlackKey) {
              noteColor = '#cc7a00'; // 어두운 주황색 (흑건반)
              borderColor = '#e68a00';
            } else {
              noteColor = '#ffa500'; // 밝은 주황색 (백건반)
              borderColor = '#ff8c00';
            }
          } else {
            // 선택된 노트: 벨로시티에 따라 채도 조정하되 더 어두운 톤
            const normalizedVelocity = Math.max(0, Math.min(127, velocity));
            const saturation = (normalizedVelocity / 127) * 100;
            
            if (isBlackKey) {
              // 선택된 흑건반: 더 어두운 톤
              const adjustedSaturation = (66 * saturation) / 100;
              noteColor = `hsl(214, ${adjustedSaturation}%, 35%)`;
              borderColor = `hsl(214, ${adjustedSaturation}%, var(--note-selected-border-lightness-black))`;
            } else {
              // 선택된 백건반: 더 어두운 톤
              noteColor = `hsl(214, ${saturation}%, 50%)`;
              borderColor = `hsl(214, ${saturation}%, var(--note-selected-border-lightness))`;
            }
          }
        } else {
          noteColor = getVelocityColor(velocity, isBlackKey);
          borderColor = getVelocityBorderColor(velocity, isBlackKey);
        }
        
        return (
          <div
            key={uniqueKey}
            data-note-pitch={note.note}
            data-note-start={note.startTick}
            data-note-duration={note.durationTicks}
            className={`${styles.midiNote} ${isBlackKey ? styles.midiNoteBlack : ''} ${isSelected ? styles.midiNoteSelected : ''}`}
            style={{
              left: `${noteX}px`,
              width: `${noteWidth}px`,
              top: `${noteY}%`,
              height: `${noteHeight}%`,
              backgroundColor: noteColor,
              borderColor: borderColor,
              opacity: (isDragged || isResized) ? MIDI_EDITOR_CONSTANTS.NOTE_OPACITY_DRAGGING : MIDI_EDITOR_CONSTANTS.NOTE_OPACITY_NORMAL,
              cursor: (isSplitMode(cursorMode) && splitPreviewNoteIndex === index) ? 'none' : ((resizingNoteIndex === index || hoveredResizeHandle === index) ? 'ew-resize' : (isSelected ? 'grab' : 'pointer')),
            }}
          />
        );
      })}
      
      {/* 자를 위치 미리보기 선 */}
      {isSplitMode(cursorMode) && splitPreviewX !== null && splitPreviewNoteIndex !== null && (() => {
        // 노트 정보 가져오기 (visibleNotes에서 찾기)
        const noteInfo = visibleNotes.find(n => n.index === splitPreviewNoteIndex);
        if (!noteInfo) return null;
        
        const lane = findLaneByPitch(lanes, noteInfo.note.note);
        
        if (!lane) return null;
        
        const noteY = lane.top;
        const noteHeight = lane.height;
        
        return (
          <div
            key="split-preview-line"
            className={styles.splitPreviewLine}
            style={{
              position: 'absolute',
              left: `${splitPreviewX}px`,
              top: `${noteY}%`,
              width: '2px',
              height: `${noteHeight}%`,
              pointerEvents: 'none',
              zIndex: 20,
            }}
          />
        );
      })()}
      
      {/* 드래그 중인 노트 표시 */}
      {drawingNote && isDrawing && (() => {
        const gridSize = mapper.beatDurationAt(drawingNote.startTime);
        
        const pencil = drawingNote.pencil && mapper.rangeToLocal(drawingNote.pencil.range.startTick, drawingNote.pencil.range.durationTicks);
        const noteX = (pencil?.startTime ?? drawingNote.startTime) * pixelsPerSecond;
        const endTime = drawingNote.endTime !== undefined 
          ? drawingNote.endTime 
          : drawingNote.startTime + gridSize;
        const duration = Math.max(gridSize, endTime - drawingNote.startTime);
        const noteWidth = (pencil?.duration ?? duration) * pixelsPerSecond;
        
        const lane = findLaneByPitch(lanes, drawingNote.note);
        
        if (!lane) return null;
        
        const noteY = lane.top;
        const noteHeight = lane.height;
        const isBlackKey = lane.isBlackKey;
        
        return (
          <div
            key="drawing-note"
            className={`${styles.midiNoteDrawing} ${isBlackKey ? styles.midiNoteDrawingBlack : ''}`}
            style={{
              left: `${noteX}px`,
              width: `${noteWidth}px`,
              top: `${noteY}%`,
              height: `${noteHeight}%`,
            }}
          />
        );
      })()}
      
      {/* 복제 모드 미리보기 (Ctrl 키를 누른 상태로 드래그 중일 때) */}
      {isDragging && isCtrlPressedDuringDrag && dragStartNotes.length > 0 && dragOffset && (() => {
        return dragStartNotes.map(({ note: originalNote }, idx) => {
          // 시간 오프셋을 Tick으로 변환
          const originalStartTick = originalNote.startTick ?? 0;
          const originalDurationTicks = originalNote.durationTicks ?? 0;

          
          // 새로운 Tick 위치 계산
          let newStartTick = originalStartTick + timeOffsetTicks;
          newStartTick = Math.max(0, newStartTick);
          
          // Tick을 시간으로 변환
          const { startTime: newStartTime, duration: newDuration } = mapper.rangeToLocal(newStartTick, originalDurationTicks);
          
          const newPitch = Math.max(0, Math.min(127, originalNote.note + dragOffset.pitch));
          
          const noteX = newStartTime * pixelsPerSecond;
          const noteWidth = newDuration * pixelsPerSecond;
          
          const lane = findLaneByPitch(lanes, newPitch);
          
          if (!lane) return null;
          
          const noteY = lane.top;
          const noteHeight = lane.height;
          const isBlackKey = lane.isBlackKey;
          
          // 파트 범위 확인
          const part = selectProject().midiParts.find(p => p.id === partId);
          if (!part) return null;
          if (newStartTick + originalDurationTicks > part.durationTicks) {
            return null;
          }
          
          // 벨로시티 값
          const velocity = originalNote.velocity ?? 100;
          const normalizedVelocity = Math.max(0, Math.min(127, velocity));
          const saturation = (normalizedVelocity / 127) * 100;
          
          let noteColor: string;
          let borderColor: string;
          
          if (isBlackKey) {
            const adjustedSaturation = (66 * saturation) / 100;
            noteColor = `hsl(214, ${adjustedSaturation}%, 35%)`;
            borderColor = `hsl(214, ${adjustedSaturation}%, var(--note-selected-border-lightness-black))`;
          } else {
            noteColor = `hsl(214, ${saturation}%, 50%)`;
            borderColor = `hsl(214, ${saturation}%, var(--note-selected-border-lightness))`;
          }
          
          return (
            <div
              key={`duplicate-preview-${idx}`}
              className={`${styles.midiNote} ${isBlackKey ? styles.midiNoteBlack : ''}`}
              style={{
                position: 'absolute',
                left: `${noteX}px`,
                width: `${noteWidth}px`,
                top: `${noteY}%`,
                height: `${noteHeight}%`,
                backgroundColor: noteColor,
                borderColor: borderColor,
                opacity: 0.6, // 미리보기는 반투명
                pointerEvents: 'none',
                zIndex: 15,
              }}
            />
          );
        }).filter(Boolean);
      })()}
    </>
  );
};

