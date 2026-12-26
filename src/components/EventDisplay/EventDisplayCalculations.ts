/**
 * EventDisplay 컴포넌트의 계산 로직
 * 위치 계산, 스냅 계산, 마디 마커 계산 등의 순수 함수들을 제공합니다.
 */

import type { MeasureMarker } from './EventDisplayTypes';
import type { TempoEvent, MidiPart } from '../../types/project';
import { createPartTimeMapper } from '../../domain/timing/partTimeMapper';
import { ticksToSecondsPure, secondsToTicksPure, ticksToMeasurePure } from '../../utils/midiTickUtils';
import type { CalculateDropPositionParams, CalculatePartResizePreviewParams, CalculateSplitPreviewParams, DropPositionResult, ResizeState } from './EventDisplayLogicTypes';
import { TIMELINE_CONSTANTS } from '../../constants/ui';
import { createArrangementGrid, type ArrangementGrid } from './arrangementGrid';

/**
 * 마디 마커를 계산합니다.
 * 
 * @param bpm - BPM (Beats Per Minute)
 * @param timeSignature - 타임 시그니처 [beatsPerMeasure, beatUnit]
 * @param pixelsPerSecond - 초당 픽셀 수
 * @param startTime - 시작 시간 (초)
 * @param maxMeasures - 최대 마디 수 (기본값: 150)
 * @returns 마디 마커 배열
 */
export function calculateMeasureMarkers(
  bpm: number,
  timeSignature: [number, number],
  pixelsPerSecond: number,
  startTime: number,
  maxMeasures: number = 150
): MeasureMarker[] {
  const beatsPerMeasure = timeSignature[0];
  const beatUnit = timeSignature[1];
  const noteValueRatio = 4 / beatUnit;
  const secondsPerBeat = (60 / bpm) * noteValueRatio;
  const secondsPerMeasure = beatsPerMeasure * secondsPerBeat;
  
  // 타임 시그니처에 맞춰서 마디 마커 위치 계산
  const markers: MeasureMarker[] = [];
  for (let i = 0; i <= maxMeasures; i++) {
    const measureTime = i * secondsPerMeasure;
    const xPosition = (measureTime - startTime) * pixelsPerSecond;
    markers.push({
      measure: i,
      x: xPosition,
    });
  }
  return markers;
}

export function calculateMeasureMarkersInRange(
  grid: ArrangementGrid,
  pixelsPerSecond: number,
  startTime: number,
  rangeStartTime: number,
  rangeEndTime: number
): MeasureMarker[] {
  const markers: MeasureMarker[] = [];
  const endMeasure = grid.measureAt(rangeEndTime) + 1;
  for (let i = grid.measureAt(rangeStartTime); i <= endMeasure; i++) {
    markers.push({ measure: i, x: (grid.measureTime(i) - startTime) * pixelsPerSecond });
  }
  return markers;
}

// 마지막 클립 뒤에 남겨 두는 4/4 마디 수
const TRAILING_MEASURES = 16;

/**
 * 전체 타임라인 너비를 계산합니다.
 * 4/4 박자 기준 기본 마디 수를 최소 폭으로 하고, 마지막 클립이 그보다 뒤에서 끝나면 여유를 두고 늘립니다.
 *
 * @param bpm - BPM (Beats Per Minute)
 * @param pixelsPerSecond - 초당 픽셀 수
 * @param contentEndSeconds - 마지막 클립이 끝나는 시각 (초)
 * @returns 전체 너비 (픽셀)
 */
export function calculateTotalWidth(
  bpm: number,
  pixelsPerSecond: number,
  contentEndSeconds = 0
): number {
  const secondsPerMeasure = 4 * (60 / bpm);
  return Math.max(
    TIMELINE_CONSTANTS.DEFAULT_MEASURES * secondsPerMeasure,
    contentEndSeconds + TRAILING_MEASURES * secondsPerMeasure
  ) * pixelsPerSecond;
}

/**
 * 시간(초)을 비트 단위로 스냅합니다.
 * 
 * @param time - 스냅할 시간 (초)
 * @param bpm - BPM (Beats Per Minute)
 * @param timeSignature - 타임 시그니처 [beatsPerMeasure, beatUnit]
 * @returns 스냅된 시간 (초)
 */
export function snapTimeToBeat(
  time: number,
  bpm: number,
  timeSignature: [number, number]
): number {
  const beatUnit = timeSignature[1];
  const noteValueRatio = 4 / beatUnit;
  const secondsPerBeat = (60 / bpm) * noteValueRatio;
  return Math.round(time / secondsPerBeat) * secondsPerBeat;
}

/**
 * Tick을 비트 단위로 스냅합니다.
 * 
 * @param tick - 스냅할 Tick 값
 * @param ppqn - Pulses Per Quarter Note
 * @returns 스냅된 Tick 값
 */
export function snapTickToBeat(
  tick: number,
  ppqn: number
): number {
  return Math.round(tick / ppqn) * ppqn;
}

/**
 * 두 좌표를 드래그 방향과 무관한 선택 사각형으로 변환합니다.
 */
export function calculateSelectionRectangle(
  start: { x: number; y: number },
  end: { x: number; y: number }
): { left: number; right: number; top: number; bottom: number } {
  return {
    left: Math.min(start.x, end.x),
    right: Math.max(start.x, end.x),
    top: Math.min(start.y, end.y),
    bottom: Math.max(start.y, end.y),
  };
}

/**
 * 드래그 오프셋을 기준으로 각 파트의 드롭 위치를 계산합니다.
 */
export function calculatePartDropPosition({
  partDragStart,
  partDragOffset,
  draggedPartsInfo,
  pixelsPerSecond,
  tracks,
  trackHeights,
  isTrackMovingMode,
  isQuantizeEnabled,
  bpm,
  tempoMap,
  timeSignature,
  ppqn,
}: CalculateDropPositionParams): DropPositionResult {
  // 드래그 거리(초)를 드래그한 파트의 시작 위치에서 템포맵을 따라 tick으로 환산한다.
  const offsetTicks = createPartTimeMapper(tempoMap ?? [{ tick: 0, mpqn: 60_000_000 / bpm }], timeSignature, ppqn, 0)
    .tickDelta(partDragStart.partStartTick, partDragOffset.x / pixelsPerSecond);

  let baseNewStartTick = Math.max(0, partDragStart.partStartTick + offsetTicks);
  if (isQuantizeEnabled) {
    baseNewStartTick = Math.max(0, Math.round(baseNewStartTick / ppqn) * ppqn);
  }

  // Clamp the group after snapping so every part keeps the same tick delta.
  let earliestStartTick = partDragStart.partStartTick;
  for (const part of draggedPartsInfo) {
    earliestStartTick = Math.min(earliestStartTick, part.originalStartTick);
  }
  baseNewStartTick = Math.max(baseNewStartTick, partDragStart.partStartTick - earliestStartTick);

  const baseTickDelta = baseNewStartTick - partDragStart.partStartTick;
  let baseNewTrackId = partDragStart.partTrackId;

  if (isTrackMovingMode && tracks.length > 0) {
    const dragY = partDragStart.y + partDragOffset.y;

    if (dragY < 0) {
      baseNewTrackId = tracks[0].id;
    } else {
      let accumulatedHeight = 0;
      const targetTrack = tracks.find((track) => {
        const trackHeight = trackHeights.get(track.id) || 70;
        const isWithinTrack = dragY >= accumulatedHeight && dragY < accumulatedHeight + trackHeight;
        accumulatedHeight += trackHeight;
        return isWithinTrack;
      });

      baseNewTrackId = targetTrack?.id ?? tracks[tracks.length - 1].id;
    }
  }

  const baseOriginalTrackIndex = tracks.findIndex((track) => track.id === partDragStart.partTrackId);
  const baseNewTrackIndex = tracks.findIndex((track) => track.id === baseNewTrackId);
  const trackIndexDelta = baseNewTrackIndex - baseOriginalTrackIndex;

  const partDropPositions = draggedPartsInfo.map(({ partId, originalStartTick, originalTrackId }) => {
    const originalTrackIndex = tracks.findIndex((track) => track.id === originalTrackId);
    const newTrackIndex = originalTrackIndex + trackIndexDelta;
    const newTrackId = newTrackIndex >= 0 && newTrackIndex < tracks.length
      ? tracks[newTrackIndex].id
      : originalTrackId;

    return {
      partId,
      newStartTick: originalStartTick + baseTickDelta,
      newTrackId,
    };
  });

  return {
    baseTickDelta,
    trackIndexDelta,
    baseNewTrackId,
    partDropPositions,
  };
}

/**
 * 마우스 위치를 기준으로 좌우 파트 리사이즈 미리보기를 계산합니다.
 */
export function calculatePartResizePreview({
  resizeSide,
  resizeStart,
  mouseX,
  timelineStartTime,
  pixelsPerSecond,
  tempoMap,
  timeSignature,
  ppqn,
  isQuantizeEnabled,
  minDurationTicks,
}: CalculatePartResizePreviewParams): ResizeState['resizePreview'] {
  const mouseTime = (mouseX / pixelsPerSecond) + timelineStartTime;
  const { startTick: mouseTick } = secondsToTicksPure(
    mouseTime,
    0,
    tempoMap,
    timeSignature,
    ppqn
  );
  const originalPartEndTick = resizeStart.originalStartTick + resizeStart.originalDurationTicks;

  if (resizeSide === 'right') {
    let durationTicks = Math.max(minDurationTicks, mouseTick - resizeStart.originalStartTick);

    if (isQuantizeEnabled) {
      const endTick = resizeStart.originalStartTick + durationTicks;
      const snappedEndTick = Math.round(endTick / ppqn) * ppqn;
      durationTicks = Math.max(minDurationTicks, snappedEndTick - resizeStart.originalStartTick);
    }

    return {
      startTick: resizeStart.originalStartTick,
      durationTicks,
    };
  }

  let startTick = Math.max(0, mouseTick);
  if (isQuantizeEnabled) {
    startTick = Math.max(0, Math.round(startTick / ppqn) * ppqn);
  }

  const durationTicks = originalPartEndTick - startTick;
  if (durationTicks < minDurationTicks) {
    return null;
  }

  return { startTick, durationTicks };
}

/**
 * 파트 시작 tick 변경 후에도 노트의 절대 시작 위치가 유지되도록 상대 tick을 보정합니다.
 */
export function rebasePartNotesToStartTick(
  notes: MidiPart['notes'],
  currentPartStartTick: number,
  newPartStartTick: number
): MidiPart['notes'] {
  return notes.map((note) => {
    const noteStartTick = note.startTick ?? 0;
    const noteDurationTicks = note.durationTicks ?? 0;
    const absoluteNoteStartTick = currentPartStartTick + noteStartTick;

    return {
      ...note,
      startTick: absoluteNoteStartTick - newPartStartTick,
      durationTicks: noteDurationTicks,
    };
  });
}

/**
 * 파트의 시작 시간과 길이를 Tick에서 픽셀 위치로 변환합니다.
 * 
 * @param partStartTick - 파트 시작 Tick
 * @param partDurationTicks - 파트 길이 (Tick)
 * @param tempoMap - 템포 맵
 * @param timeSignature - 타임 시그니처 [beatsPerMeasure, beatUnit]
 * @param ppqn - Pulses Per Quarter Note
 * @param pixelsPerSecond - 초당 픽셀 수
 * @returns 파트의 픽셀 위치와 크기 { x: 픽셀, width: 픽셀, startTime: 초, duration: 초 }
 */
export function calculatePartPixelPosition(
  partStartTick: number,
  partDurationTicks: number,
  tempoMap: TempoEvent[],
  timeSignature: [number, number],
  ppqn: number,
  pixelsPerSecond: number
): { x: number; width: number; startTime: number; duration: number } {
  const { startTime, duration } = ticksToSecondsPure(
    partStartTick,
    partDurationTicks,
    tempoMap,
    timeSignature,
    ppqn
  );
  const x = startTime * pixelsPerSecond;
  const width = duration * pixelsPerSecond;
  return { x, width, startTime, duration };
}

/**
 * 선택 사각형과 겹치는 MIDI 파트 ID를 계산합니다.
 */
export function calculateMarqueeSelectedPartIds({
  selectionRectangle,
  tracks,
  midiParts,
  trackHeights,
  tempoMap,
  timeSignature,
  ppqn,
  pixelsPerSecond,
}: {
  selectionRectangle: { left: number; right: number; top: number; bottom: number };
  tracks: Array<{ id: string }>;
  /** 오디오 조각도 같은 모양으로 함께 넘깁니다. */
  midiParts: Array<Pick<MidiPart, 'id' | 'trackId' | 'startTick' | 'durationTicks'>>;
  trackHeights: Map<string, number>;
  tempoMap: TempoEvent[];
  timeSignature: [number, number];
  ppqn: number;
  pixelsPerSecond: number;
}): Set<string> {
  const selectedPartIds = new Set<string>();
  const partsByTrackId = new Map<string, Parameters<typeof calculateMarqueeSelectedPartIds>[0]['midiParts']>();
  let accumulatedHeight = 0;

  midiParts.forEach((part) => {
    const trackParts = partsByTrackId.get(part.trackId) ?? [];
    trackParts.push(part);
    partsByTrackId.set(part.trackId, trackParts);
  });

  tracks.forEach((track) => {
    const trackHeight = trackHeights.get(track.id) || 70;
    const trackTop = accumulatedHeight;
    const trackBottom = accumulatedHeight + trackHeight;
    accumulatedHeight = trackBottom;

    if (selectionRectangle.bottom < trackTop || selectionRectangle.top > trackBottom) {
      return;
    }

    (partsByTrackId.get(track.id) ?? []).forEach((part) => {
      const { x: partLeft, width: partWidth } = calculatePartPixelPosition(
        part.startTick,
        part.durationTicks,
        tempoMap,
        timeSignature,
        ppqn,
        pixelsPerSecond
      );
      const partRight = partLeft + partWidth;

      if (partRight >= selectionRectangle.left && partLeft <= selectionRectangle.right) {
        selectedPartIds.add(part.id);
      }
    });
  });

  return selectedPartIds;
}

/**
 * 마우스 X 좌표를 시간(초)으로 변환합니다.
 * 
 * @param x - 마우스 X 좌표 (픽셀)
 * @param pixelsPerSecond - 초당 픽셀 수
 * @param startTime - 시작 시간 (초, 선택)
 * @returns 시간 (초)
 */
export function pixelToTime(
  x: number,
  pixelsPerSecond: number,
  startTime: number = 0
): number {
  return (x / pixelsPerSecond) + startTime;
}

/**
 * 시간(초)을 픽셀 좌표로 변환합니다.
 * 
 * @param time - 시간 (초)
 * @param pixelsPerSecond - 초당 픽셀 수
 * @param startTime - 시작 시간 (초, 선택)
 * @returns 픽셀 좌표
 */
export function timeToPixel(
  time: number,
  pixelsPerSecond: number,
  startTime: number = 0
): number {
  return (time - startTime) * pixelsPerSecond;
}

/**
 * 파트 내부에서 클릭한 위치를 상대 시간으로 변환합니다.
 * 
 * @param clickX - 클릭한 X 좌표 (픽셀)
 * @param partX - 파트 시작 X 좌표 (픽셀)
 * @param pixelsPerSecond - 초당 픽셀 수
 * @returns 파트 내부 상대 시간 (초)
 */
export function calculateRelativeClickTime(
  clickX: number,
  partX: number,
  pixelsPerSecond: number
): number {
  return (clickX - partX) / pixelsPerSecond;
}

/**
 * 스냅된 시간이 파트 범위 내에 있는지 확인합니다.
 * 
 * @param snappedTime - 스냅된 상대 시간 (초)
 * @param partDuration - 파트 길이 (초)
 * @returns 파트 범위 내에 있으면 true
 */
export function isSnappedTimeInPartRange(
  snappedTime: number,
  partDuration: number
): boolean {
  return snappedTime >= 0 && snappedTime <= partDuration;
}

/**
 * 스플릿 미리보기 X 좌표를 계산합니다.
 * 
 * @param params - 스플릿 미리보기 계산 파라미터
 * @returns 미리보기 X 좌표 또는 null (파트 범위를 벗어났을 때)
 */
export function calculateSplitPreviewX(
  params: CalculateSplitPreviewParams
): number | null {
  const {
    mouseX,
    part,
    pixelsPerSecond,
    timeSignature,
    ppqn,
    tempoMap,
    isQuantizeEnabled
  } = params;

  // 파트 위치 계산
  const partStartTick = part.startTick;
  const partDurationTicks = part.durationTicks;
  const { startTime: partStartTime, duration: partDuration } = ticksToSecondsPure(
    partStartTick,
    partDurationTicks,
    tempoMap,
    timeSignature,
    ppqn
  );
  const partX = partStartTime * pixelsPerSecond;
  const partWidth = partDuration * pixelsPerSecond;
  const partRight = partX + partWidth;

  // 파트 내부에 있는지 확인
  if (mouseX >= partX && mouseX <= partRight) {
    let previewX = mouseX;
    
    // 퀀타이즈가 활성화되어 있으면 그리드에 스냅
    if (isQuantizeEnabled) {
      // 마우스 X 좌표를 절대 시간으로 변환
      const clickTime = calculateRelativeClickTime(mouseX, partX, pixelsPerSecond);
      const absoluteClickTime = partStartTime + clickTime;
      
      // 퀀타이즈 그리드에 스냅
      const snappedAbsoluteTime = createArrangementGrid(tempoMap, timeSignature, ppqn).snapTime(absoluteClickTime);
      
      // 스냅된 시간이 파트 범위 내에 있는지 확인
      const snappedTime = snappedAbsoluteTime - partStartTime;
      if (isSnappedTimeInPartRange(snappedTime, partDuration)) {
        // 다시 픽셀 좌표로 변환
        previewX = partX + snappedTime * pixelsPerSecond;
        return previewX;
      }
    }
    
    return previewX;
  }
  
  return null;
}

/**
 * 스플릿 실행 시 사용할 measure 위치를 계산합니다.
 * 
 * @param clickX - 클릭한 X 좌표 (픽셀)
 * @param part - 파트 정보
 * @param partX - 파트의 X 좌표 (픽셀)
 * @param partStartTime - 파트 시작 시간 (초)
 * @param partDuration - 파트 길이 (초)
 * @param pixelsPerSecond - 초당 픽셀 수
 * @param timeSignature - 타임 시그니처
 * @param ppqn - PPQN
 * @param tempoMap - 템포 맵
 * @param isQuantizeEnabled - 퀀타이즈 활성화 여부
 * @param bpm - BPM
 * @returns 상대 measure 위치 또는 null (범위를 벗어났을 때)
 */
export function calculateSplitMeasure(
  clickX: number,
  part: MidiPart,
  partX: number,
  partStartTime: number,
  partDuration: number,
  pixelsPerSecond: number,
  timeSignature: [number, number],
  ppqn: number,
  tempoMap: TempoEvent[],
  isQuantizeEnabled: boolean,
  _bpm: number
): number | null {
  // 클릭한 위치를 절대 시간으로 변환
  const clickTime = calculateRelativeClickTime(clickX, partX, pixelsPerSecond);
  let absoluteClickTime = partStartTime + clickTime;
  
  // 퀀타이즈가 활성화되어 있으면 그리드에 스냅
  if (isQuantizeEnabled) {
    const snappedAbsoluteTime = createArrangementGrid(tempoMap, timeSignature, ppqn).snapTime(absoluteClickTime);
    
    // 스냅된 시간이 파트 범위를 벗어나면 원래 시간 사용
    const snappedTime = snappedAbsoluteTime - partStartTime;
    if (!isSnappedTimeInPartRange(snappedTime, partDuration)) {
      absoluteClickTime = partStartTime + clickTime;
    } else {
      absoluteClickTime = snappedAbsoluteTime;
    }
  }
  
  // 절대 시간을 tick으로 변환
  const { startTick: absoluteSplitTick } = secondsToTicksPure(
    absoluteClickTime,
    0,
    tempoMap,
    timeSignature,
    ppqn
  );
  
  // 파트 기준 상대 위치로 변환 (tick → measure)
  const relativeSplitTick = absoluteSplitTick - part.startTick;
  const { measureDuration: relativeSplitMeasure } = ticksToMeasurePure(0, relativeSplitTick, timeSignature, ppqn);
  
  const { measureDuration: partMeasureDuration } = ticksToMeasurePure(0, part.durationTicks, timeSignature, ppqn);
  
  // 범위 확인
  if (relativeSplitMeasure > 0 && relativeSplitMeasure < partMeasureDuration) {
    return relativeSplitMeasure;
  }
  
  return null;
}

/**
 * 두 지점을 덮는 마디 단위의 새 파트 범위를 구합니다.
 * 기준 지점이 있는 빈 구간을 넘지 않으며, 기준 지점에 파트가 있으면 null입니다.
 */
export function calculateBarPart(
  anchorTick: number,
  otherTick: number,
  barTicks: number,
  parts: ReadonlyArray<{ startTick: number; durationTicks: number }>,
): { startTick: number; durationTicks: number } | null {
  let gapStart = 0;
  let gapEnd = Infinity;
  for (const part of parts) {
    const end = part.startTick + part.durationTicks;
    if (end <= anchorTick) gapStart = Math.max(gapStart, end);
    else if (part.startTick > anchorTick) gapEnd = Math.min(gapEnd, part.startTick);
    else return null;
  }
  const low = Math.max(0, Math.min(anchorTick, otherTick));
  const high = Math.max(0, anchorTick, otherTick);
  const startTick = Math.max(gapStart, Math.floor(low / barTicks) * barTicks);
  const endTick = Math.min(gapEnd, (Math.floor(high / barTicks) + 1) * barTicks);
  return endTick > startTick ? { startTick, durationTicks: endTick - startTick } : null;
}
