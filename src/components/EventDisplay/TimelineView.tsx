import React from 'react';
import styles from './EventDisplay.module.css';
import { EVENT_DISPLAY_CONSTANTS } from '../../constants/ui';
import { createPartTimeMapper } from '../../domain/timing/partTimeMapper';
import { createClipThumbnail } from './clipThumbnail';
import { getProject } from '../../store/projectStore';
import { findMidiPartsByTrackId, findMidiPartById } from '../../store/projectState';
import { isSplitMode } from '../../store/uiStore';
import type { Track, MidiNote } from '../../types/project';

// 리사이즈 핸들 크기 (픽셀 단위, 줌 레벨과 무관하게 고정)
const RESIZE_HANDLE_WIDTH_PX = 15;

/**
 * TimelineView 컴포넌트 Props
 * Phase 9: EventDisplay 뷰 레이어 컴포넌트 생성
 */
export interface TimelineViewProps {
  /** Export 범위 시작 시간 (초, 선택) */
  exportRangeStart: number | null;
  /** Export 범위 종료 시간 (초, 선택) */
  exportRangeEnd: number | null;
  /** 시작 시간 (초) */
  startTime: number;
  /** visible window start time (seconds) */
  visibleStartTime: number;
  /** visible window end time (seconds) */
  visibleEndTime: number;
  /** 초당 픽셀 수 (줌 레벨) */
  pixelsPerSecond: number;
  /** 전체 너비 (픽셀) */
  totalWidth: number;
  /** 녹음 중 여부 */
  /** 플레이헤드 드래그 시작 핸들러 */
  /** 트랙 배열 */
  tracks: Track[];
  /** 트랙별 높이 맵 */
  trackHeights: Map<string, number>;
  /** 선택된 트랙 ID */
  selectedTrackId: string | null | undefined;
  /** 마디 마커 배열 */
  measureMarkers: Array<{ measure: number; x: number }>;
  /** 트랙 마우스 다운 핸들러 */
  onTrackMouseDown: (e: React.MouseEvent, trackId: string) => void;
  /** 트랙 클릭 핸들러 */
  onTrackClick: (e: React.MouseEvent) => void;
  /** Step 9.4.1: 기본 미디파트 클립 렌더링 props */
  /** BPM */
  bpm: number;
  /** 타임 시그니처 */
  timeSignature: [number, number];
  /** PPQN (Pulses Per Quarter Note) */
  ppqn: number;
  /** 드래그 중 여부 */
  isDraggingPart: boolean;
  /** 드래그 중인 파트 정보 */
  draggedPartsInfo: Array<{ partId: string; originalStartTick: number; originalTrackId: string }>;
  /** 드래그 오프셋 */
  partDragOffset: { x: number; y: number };
  /** 리사이즈 중 여부 */
  isResizingPart: boolean;
  /** 리사이즈 중인 파트 ID */
  resizePartId: string | null;
  /** 리사이즈 미리보기 */
  resizePreview: { startTick: number; durationTicks: number } | null;
  /** 리사이즈 시작 정보 (EventDisplay에서 계산한 원본 기준) */
  resizeStart: { originalStartTick: number; originalDurationTicks: number } | null;
  /** 리사이즈 방향 */
  resizeSide: 'left' | 'right' | null;
  /** 트랙 간 이동 모드 */
  isTrackMovingMode: boolean;
  /** 드래그 시작 정보 */
  partDragStart: { x: number; y: number; partStartTick: number; partTrackId: string; clickOffsetX: number } | null;
  /** 드래그 중 Ctrl 키 상태 */
  isCtrlPressedDuringDrag: boolean;
  /** 선택된 클립 ID들 */
  selectedClipIds: Set<string>;
  /** 호버된 파트 ID */
  hoveredPartId: string | null;
  /** 커서 모드 */
  cursorMode: 'splitByKey3Normal' | 'splitByKey3Quantized' | 'splitByAltNormal' | 'splitByAltQuantized' | 'mergeByKey4' | null;
  /** 퀀타이즈 활성화 여부 */
  isQuantizeEnabled: boolean;
  /** 컨텐츠 영역 ref */
  contentRef: React.RefObject<HTMLDivElement | null>;
  /** 이벤트 핸들러 */
  onPartClick: (partId: string, e: React.MouseEvent) => void;
  onPartDoubleClick: (partId: string, e: React.MouseEvent) => void;
  onPartMouseDown: (partId: string, e: React.MouseEvent) => void;
  onPartMouseEnter: (partId: string, e: React.MouseEvent) => void;
  onPartMouseLeave: (partId: string) => void;
  onPartMouseMove: (partId: string, e: React.MouseEvent) => void;
  onSetHoveredPartId: (partId: string | null) => void;
  onSetSplitPreviewX: (x: number | null) => void;
  onSetSplitPreviewPartId: (partId: string | null) => void;
  /** Step 9.4.3: Split 미리보기 선 props */
  splitPreviewX: number | null;
  splitPreviewPartId: string | null;
  /** Step 9.4.4: 드래그 미리보기 props */
  calculateDropPosition: () => { baseNewTrackId: string | null; partDropPositions: Array<{ partId: string; newStartTick: number; newTrackId: string }> } | null;
  /** Step 9.5: Ctrl+드래그 클립 생성 미리보기 props */
  isDragging: boolean;
  dragStart: { x: number; y: number; trackId: string } | null;
  dragCurrent: { x: number; y: number } | null;
}

/**
 * TimelineView 컴포넌트
 * EventDisplay의 렌더링 로직을 담당하는 뷰 레이어 컴포넌트
 * Phase 9: EventDisplay 뷰 레이어 컴포넌트 생성
 */
export const TimelineView: React.FC<TimelineViewProps> = ({
  exportRangeStart,
  exportRangeEnd,
  startTime,
  visibleStartTime,
  visibleEndTime,
  pixelsPerSecond,
  totalWidth,
  tracks,
  trackHeights,
  selectedTrackId,
  measureMarkers,
  onTrackMouseDown,
  onTrackClick,
  timeSignature,
  ppqn,
  isDraggingPart,
  draggedPartsInfo,
  isResizingPart,
  resizePartId,
  resizePreview,
  resizeStart,
  resizeSide,
  isTrackMovingMode,
  partDragStart,
  isCtrlPressedDuringDrag,
  selectedClipIds,
  hoveredPartId,
  cursorMode,
  isQuantizeEnabled: _isQuantizeEnabled,
  contentRef: _contentRef,
  onPartClick,
  onPartDoubleClick,
  onPartMouseDown,
  onPartMouseEnter,
  onPartMouseLeave,
  onPartMouseMove,
  onSetHoveredPartId: _onSetHoveredPartId,
  onSetSplitPreviewX: _onSetSplitPreviewX,
  onSetSplitPreviewPartId: _onSetSplitPreviewPartId,
  // Step 9.4.3: Split 미리보기 선 props
  splitPreviewX,
  splitPreviewPartId,
  // Step 9.4.4: 드래그 미리보기 props
  calculateDropPosition,
  // Step 9.5: Ctrl+드래그 클립 생성 미리보기 props
  isDragging,
  dragStart,
  dragCurrent,
}) => {
  const tempoMap = getProject().timing?.tempoMap ?? [];
  const dropPositions = isDraggingPart && partDragStart ? calculateDropPosition()?.partDropPositions ?? [] : [];
  const dropsByPart = new Map(dropPositions.map(drop => [drop.partId, drop]));
  const projectClip = (startTick: number, durationTicks: number) => createClipThumbnail(
    createPartTimeMapper(tempoMap, timeSignature, ppqn, startTick), durationTicks, visibleStartTime, visibleEndTime
  );
  return (
    <>
      {/* Export 범위 오버레이 */}
      {exportRangeStart !== null && exportRangeEnd !== null && (() => {
        const rangeStartX = (exportRangeStart - startTime) * pixelsPerSecond;
        const rangeEndX = (exportRangeEnd - startTime) * pixelsPerSecond;
        const rangeLeft = Math.min(rangeStartX, rangeEndX);
        const rangeWidth = Math.abs(rangeEndX - rangeStartX);
        
        if (rangeLeft >= -totalWidth && rangeLeft <= totalWidth) {
          return (
            <>
              <div
                className={styles.exportRangeOverlay}
                style={{
                  left: `${rangeLeft}px`,
                  width: `${rangeWidth}px`,
                }}
              />
              {/* Left Locator Line */}
              <div
                className={styles.leftLocatorLine}
                style={{ left: `${rangeStartX}px` }}
              />
              {/* Right Locator Line */}
              <div
                className={styles.rightLocatorLine}
                style={{ left: `${rangeEndX}px` }}
              />
            </>
          );
        }
        return null;
      })()}
      
      {/* Left Locator만 있는 경우 */}
      {exportRangeStart !== null && exportRangeEnd === null && (() => {
        const rangeStartX = (exportRangeStart - startTime) * pixelsPerSecond;
        if (rangeStartX >= -totalWidth && rangeStartX <= totalWidth) {
          return (
            <div
              className={styles.leftLocatorLine}
              style={{ left: `${rangeStartX}px` }}
            />
          );
        }
        return null;
      })()}
      
      {/* Right Locator만 있는 경우 */}
      {exportRangeStart === null && exportRangeEnd !== null && (() => {
        const rangeEndX = (exportRangeEnd - startTime) * pixelsPerSecond;
        if (rangeEndX >= -totalWidth && rangeEndX <= totalWidth) {
          return (
            <div
              className={styles.rightLocatorLine}
              style={{ left: `${rangeEndX}px` }}
            />
          );
        }
        return null;
      })()}
      
      {/* Step 9.2: 플레이헤드 렌더링 */}
      {/* Step 9.3: 트랙 및 마디 구분선 렌더링 */}
      {/* Step 9.4.1: 기본 미디파트 클립 렌더링 */}
      {tracks.map((track) => {
        const trackHeight = trackHeights.get(track.id) || 70; // 기본값 70px
        
        return (
          <div 
            key={track.id} 
            className={`${styles.eventTrack} ${selectedTrackId === track.id ? styles.eventTrackFocused : ''}`}
            style={{ height: `${trackHeight}px`, minHeight: `${trackHeight}px` }}
            onMouseDown={(e) => {
              // 클립이 아닌 빈 공간을 클릭한 경우에만 처리
              if (e.target instanceof HTMLElement && e.target.closest(`.${styles.clip}`)) {
                return; // 클립 클릭은 클립 핸들러에서 처리
              }
              // Alt 키를 누르고 있을 때만 트랙 레인에서 처리 (새 클립 생성)
              // 마키 선택은 이벤트 디스플레이 레벨에서 처리하므로 이벤트 전파 허용
              if (e.altKey) {
                e.stopPropagation(); // Alt 키가 있을 때만 이벤트 전파 차단
                onTrackMouseDown(e, track.id);
              } else {
                // Alt 키가 없으면 이벤트를 전파하여 eventContent의 handleContentMouseDown이 처리하도록 함
                // stopPropagation을 호출하지 않아서 이벤트가 부모로 전파됨
                // 트랙 레인 클릭 시에도 마키 선택이 시작되도록 함
              }
            }}
            onClick={(e) => {
              // 클립이 아닌 빈 공간을 클릭한 경우에만 처리
              if (e.target instanceof HTMLElement && e.target.closest(`.${styles.clip}`)) {
                return; // 클립 클릭은 클립 핸들러에서 처리
              }
              onTrackClick(e);
            }}
          >
            {/* 마디 구분선 */}
            {measureMarkers.map((marker) => (
              <div
                key={`measure-${track.id}-${marker.measure}`}
                className={styles.measureDivider}
                style={{ left: `${marker.x}px` }}
              />
            ))}
            
            {/* Step 9.4.1: 기본 미디파트 클립 렌더링 */}
            {/* 인덱스를 사용하여 트랙별 파트 조회 */}
            {findMidiPartsByTrackId(track.id)
              .map(part => {
                const drop = dropsByPart.get(part.id);
                const isDragged = isDraggingPart && drop !== undefined;
                const moving = isDragged && !isCtrlPressedDuringDrag;
                if (moving && drop.newTrackId !== track.id) return null;
                const trim = isResizingPart && resizePartId === part.id ? resizePreview : null;
                const displayStartTick = trim?.startTick ?? (moving ? drop.newStartTick : part.startTick);
                const displayPartDurationTicks = trim?.durationTicks ?? part.durationTicks;
                const thumbnail = projectClip(displayStartTick, displayPartDurationTicks);
                if (!thumbnail.visible) return null;
                const finalPartX = thumbnail.startTime * pixelsPerSecond;
                const partWidth = thumbnail.duration * pixelsPerSecond;
                const noteOffset = trim && resizeSide === 'left'
                  ? (resizeStart?.originalStartTick ?? part.startTick) - displayStartTick : 0;
                
                // 미디파트의 노트 가져오기
                const partNotes = part.notes || [];
                
                // 노트 범위 계산
                let minNote = Infinity;
                let maxNote = -Infinity;
                if (partNotes.length > 0) {
                  partNotes.forEach(note => {
                    minNote = Math.min(minNote, note.note);
                    maxNote = Math.max(maxNote, note.note);
                  });
                }
                
                const partHeight = trackHeight - 2;
                const noteRange = maxNote >= minNote ? (maxNote - minNote + 1) : 0;
                
                
                const isSelected = selectedClipIds.has(part.id);
                const isHovered = hoveredPartId === part.id;
                const showScissors = isSplitMode(cursorMode) && isHovered;
                const shouldRenderResizeHandles = !isDragged && !isSplitMode(cursorMode);


                const getNoteY = (noteValue: number) => {
                  if (partNotes.length === 0 || noteRange === 0) return 0;
                  const normalized = (maxNote - noteValue) / noteRange;
                  return normalized * (partHeight - 4) + 2;
                };
                
                return (
                  <div
                    key={part.id}
                    className={`${styles.clip} ${isSelected ? styles.clipSelected : ''} ${showScissors ? styles.clipScissorsCursor : ''}`}
                    data-part-id={part.id}
                    style={{
                      position: 'absolute',
                      left: `${finalPartX}px`,
                      width: `${partWidth}px`,
                      height: `${partHeight}px`,
                      // TimelineView 내부에서는 각 트랙 div가 이미 세로 위치를 갖고 있으므로,
                      // 클립은 트랙 내부 좌표계 기준으로 배치해야 함.
                      top: `1px`,
                      cursor: showScissors ? undefined : (isDragged ? 'grabbing' : 'grab'),
                      opacity: isDragged && !isTrackMovingMode ? EVENT_DISPLAY_CONSTANTS.PART_OPACITY_DRAGGING : (isResizingPart && resizePartId === part.id ? EVENT_DISPLAY_CONSTANTS.PART_OPACITY_RESIZING : EVENT_DISPLAY_CONSTANTS.PART_OPACITY_NORMAL),
                      zIndex: isDragged ? EVENT_DISPLAY_CONSTANTS.PART_Z_INDEX_DRAGGING : EVENT_DISPLAY_CONSTANTS.PART_Z_INDEX_NORMAL,
                    }}
                    onClick={(e) => {
                      onPartClick(part.id, e);
                    }}
                    onDoubleClick={(e) => {
                      onPartDoubleClick(part.id, e);
                    }}
                    onMouseDown={(e) => {
                      onPartMouseDown(part.id, e);
                    }}
                    onMouseEnter={(e) => {
                      onPartMouseEnter(part.id, e);
                    }}
                    onMouseLeave={() => {
                      onPartMouseLeave(part.id);
                    }}
                    onMouseMove={(e) => {
                      onPartMouseMove(part.id, e);
                    }}
                    title={showScissors ? "Alt+Click to split part" : "Click to select, Ctrl+Click for multi-select, Drag to move, double-click to edit, Alt+hover for split"}
                  >
                    {/* Step 9.4.3: 자를 위치 미리보기 선 */}
                    {showScissors && splitPreviewPartId === part.id && splitPreviewX !== null && (
                      <div
                        className={styles.splitPreviewLine}
                        style={{
                          position: 'absolute',
                          left: `${splitPreviewX - finalPartX}px`,
                          top: '0px',
                          width: '2px',
                          height: '100%',
                          pointerEvents: 'none',
                          zIndex: 20,
                        }}
                      />
                    )}
                    {/* 리사이즈 핸들 (왼쪽) */}
                    {shouldRenderResizeHandles && (
                      <div
                        className={styles.resizeHandle}
                        style={{
                          position: 'absolute',
                          left: `${-RESIZE_HANDLE_WIDTH_PX / 2}px`,
                          top: '0px',
                          width: `${RESIZE_HANDLE_WIDTH_PX}px`,
                          height: '100%',
                          cursor: 'ew-resize',
                          zIndex: 15,
                        }}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          onPartMouseDown(part.id, e);
                        }}
                      />
                    )}
                    {/* 리사이즈 핸들 (오른쪽) */}
                    {shouldRenderResizeHandles && (
                      <div
                        className={styles.resizeHandle}
                        style={{
                          position: 'absolute',
                          right: `${-RESIZE_HANDLE_WIDTH_PX / 2}px`,
                          top: '0px',
                          width: `${RESIZE_HANDLE_WIDTH_PX}px`,
                          height: '100%',
                          cursor: 'ew-resize',
                          zIndex: 15,
                        }}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          onPartMouseDown(part.id, e);
                        }}
                      />
                    )}
                    {/* 노트 미리보기는 Step 9.4.2에서 추가 */}
                    {partNotes.length > 0 && displayPartDurationTicks > 0 ? (
                      <div className={styles.clipNotesPreview}>
                        {(() => {
                          const nodes = partNotes.map((note, index) => {
                            const geometry = thumbnail.note(note.startTick + noteOffset, note.durationTicks);
                            if (!geometry) return null;
                            const { noteX, noteWidth } = geometry;
                            const noteY = getNoteY(note.note);
                            const noteHeight = Math.max(1, partHeight / (noteRange + 1));

                            return (
                              <div
                                key={index}
                                className={styles.clipNote}
                                style={{
                                  left: `${noteX}%`,
                                  top: `${noteY}px`,
                                  width: `${noteWidth}%`,
                                  height: `${noteHeight}px`,
                                }}
                              />
                            );
                          });

                          return nodes;
                        })()}
                      </div>
                    ) : (
                      <div className={styles.clipContent}>MIDI</div>
                    )}
                  </div>
                );
              })}
              
              {/* Step 9.4.4: 드래그 중인 클립들이 다른 트랙으로 이동 중일 때 미리보기 */}
              {isDraggingPart && partDragStart && (() => {
                const previewParts: React.ReactNode[] = [];
                dropPositions.forEach(({ partId, newStartTick, newTrackId }) => {
                  const part = findMidiPartById(partId);
                  if (!part) return;
                  
                  const originalTrackId = draggedPartsInfo.find(info => info.partId === partId)?.originalTrackId;
                  
                  if (!isCtrlPressedDuringDrag && part.trackId === newTrackId && part.trackId === track.id) {
                    return;
                  }
                  
                    if (newTrackId === track.id && (isCtrlPressedDuringDrag || originalTrackId !== track.id)) {
                    const thumbnail = projectClip(newStartTick, part.durationTicks);
                    if (!thumbnail.visible) return;
                    const partX = thumbnail.startTime * pixelsPerSecond;
                    const partWidth = thumbnail.duration * pixelsPerSecond;
                    const draggedPartHeight = trackHeight - 2;
                    
                    const draggedPartNotes = part.notes || [];
                    let draggedMinNote = Infinity;
                    let draggedMaxNote = -Infinity;
                    if (draggedPartNotes.length > 0) {
                      draggedPartNotes.forEach((note: MidiNote) => {
                        draggedMinNote = Math.min(draggedMinNote, note.note);
                        draggedMaxNote = Math.max(draggedMaxNote, note.note);
                      });
                    }
                    const draggedNoteRange = draggedMaxNote >= draggedMinNote ? (draggedMaxNote - draggedMinNote + 1) : 0;
                    
                    const getDraggedNoteY = (noteValue: number) => {
                      if (draggedPartNotes.length === 0 || draggedNoteRange === 0) return 0;
                      const normalized = (draggedMaxNote - noteValue) / draggedNoteRange;
                      return normalized * (draggedPartHeight - 4) + 2;
                    };
                    
                    previewParts.push(
                      <div
                        key={`drag-preview-${partId}`}
                        className={styles.clip}
                        style={{
                          position: 'absolute',
                          left: `${partX}px`,
                          width: `${partWidth}px`,
                          height: `${draggedPartHeight}px`,
                          top: `1px`,
                          cursor: 'grabbing',
                          opacity: EVENT_DISPLAY_CONSTANTS.PART_OPACITY_DRAGGING,
                          zIndex: EVENT_DISPLAY_CONSTANTS.PART_Z_INDEX_DRAGGING,
                        }}
                      >
                        {draggedPartNotes.length > 0 ? (
                          <div className={styles.clipNotesPreview}>
                            {draggedPartNotes.map((note: MidiNote, index: number) => {
                              const geometry = thumbnail.note(note.startTick, note.durationTicks);
                              if (!geometry) return null;
                              const { noteX, noteWidth } = geometry;
                              const noteY = getDraggedNoteY(note.note);
                              const noteHeight = Math.max(1, draggedPartHeight / (draggedNoteRange + 1));
                              
                              return (
                                <div
                                  key={index}
                                  className={styles.clipNote}
                                  style={{
                                    left: `${noteX}%`,
                                    top: `${noteY}px`,
                                    width: `${noteWidth}%`,
                                    height: `${noteHeight}px`,
                                  }}
                                />
                              );
                            })}
                          </div>
                        ) : (
                          <div className={styles.clipContent}>
                            MIDI
                          </div>
                        )}
                      </div>
                    );
                  }
                });
                
                return previewParts.length > 0 ? <>{previewParts}</> : null;
              })()}
              
              {/* Step 9.5: Ctrl+드래그 클립 생성 미리보기 */}
              {isDragging && dragStart && dragCurrent && dragStart.trackId === track.id && (
                <div
                  className={styles.clipPreview}
                  style={{
                    position: 'absolute',
                    left: `${Math.min(dragStart.x, dragCurrent.x)}px`,
                    width: `${Math.abs(dragCurrent.x - dragStart.x)}px`,
                    height: `${trackHeight - 2}px`,
                    top: `1px`, // TimelineView 내부에서는 각 트랙 div가 이미 세로 위치를 갖고 있으므로, 클립은 트랙 내부 좌표계 기준으로 배치
                  }}
                />
              )}
              
              {/* Step 9.5: 마키선택 영역은 EventDisplay의 eventContent 레벨에서 렌더링 */}
          </div>
        );
      })}
    </>
  );
};

