/**
 * MidiEditor 컴포넌트의 계산 로직
 * 노트 위치, 그리드 계산, 벨로시티 색상 계산 등의 순수 함수들을 제공합니다.
 */

import type { MidiNote, TempoEvent } from '../../types/project';
import { MIDI_CONSTANTS } from '../../constants/midi';
import { MIDI_EDITOR_CONSTANTS } from '../../constants/ui';
import { createPartTimeMapper } from '../../domain/timing/partTimeMapper';

/**
 * 피치를 MIDI 노트 범위로 클램핑합니다.
 * 
 * @param pitch - 클램핑할 피치 값
 * @returns 클램핑된 피치 값 (0-127)
 */
export function clampPianoPitch(pitch: number): number {
  return Math.max(
    MIDI_CONSTANTS.NOTE_MIN,
    Math.min(MIDI_CONSTANTS.NOTE_MAX, pitch)
  );
}

/**
 * 노트 이름과 옥타브를 MIDI 노트 번호로 변환합니다.
 * 
 * @param noteName - 노트 이름 ('C', 'C#', 'D', etc.)
 * @param octave - 옥타브 번호
 * @returns MIDI 노트 번호 (0-127)
 */
export function noteNameToMidiNote(noteName: string, octave: number): number {
  const noteMap: { [key: string]: number } = {
    'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5,
    'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11
  };
  return (octave + 1) * 12 + (noteMap[noteName] ?? 0);
}

/**
 * 벨로시티에 따른 색상 채도를 계산합니다.
 * 
 * @param velocity - 벨로시티 값 (0-127)
 * @param isBlackKey - 흑건반 여부
 * @returns HSL 색상 문자열
 */
export function getVelocityColor(velocity: number, isBlackKey: boolean): string {
  // 벨로시티 범위: 0-127, 기본값: 100
  // 벨로시티 100일 때 채도 100%, 벨로시티가 낮아질수록 채도 감소
  const normalizedVelocity = Math.max(0, Math.min(127, velocity));
  const saturation = (normalizedVelocity / 127) * 100; // 0-100%
  
  // 기본 색상 (벨로시티 100일 때)
  // 백건반: #4a9eff (RGB: 74, 158, 255) -> HSL: hsl(214, 100%, 65%)
  // 흑건반: #2a6ecc (RGB: 42, 110, 204) -> HSL: hsl(214, 66%, 48%)
  
  if (isBlackKey) {
    // 흑건반: HSL(214, 66%, 48%) -> 채도만 조정
    const adjustedSaturation = (66 * saturation) / 100;
    return `hsl(214, ${adjustedSaturation}%, 48%)`;
  } else {
    // 백건반: HSL(214, 100%, 65%) -> 채도만 조정
    return `hsl(214, ${saturation}%, 65%)`;
  }
}

/**
 * 벨로시티에 따른 테두리 색상을 계산합니다.
 * 
 * @param velocity - 벨로시티 값 (0-127)
 * @param isBlackKey - 흑건반 여부
 * @returns HSL 색상 문자열
 */
export function getVelocityBorderColor(velocity: number, isBlackKey: boolean): string {
  const normalizedVelocity = Math.max(0, Math.min(127, velocity));
  const saturation = (normalizedVelocity / 127) * 100;
  
  if (isBlackKey) {
    // 흑건반 테두리: #3a7edc -> HSL(214, 66%, 55%)
    const adjustedSaturation = (66 * saturation) / 100;
    return `hsl(214, ${adjustedSaturation}%, var(--note-border-lightness-black))`;
  } else {
    // 백건반 테두리: #6bb0ff -> HSL(214, 100%, 75%)
    return `hsl(214, ${saturation}%, var(--note-border-lightness))`;
  }
}

/**
 * 레인 위치를 계산합니다.
 * 피아노 롤에서 각 MIDI 노트(0-127)의 위치와 높이를 계산합니다.
 * 
 * @returns 레인 위치 정보 배열
 */
export function calculateLanePositions(): Array<{ index: number; top: number; height: number; isBlackKey: boolean }> {
  const lanes: Array<{ index: number; top: number; height: number; isBlackKey: boolean }> = [];
  const totalHeight = 100;
  const numLanes = 128; // MIDI 노트 0-127
  const blackKeyHeightRatio = MIDI_EDITOR_CONSTANTS.BLACK_KEY_LANE_HEIGHT_RATIO;
  
  // IMPORTANT:
  // 기존 구현은 blackKeyHeightRatio(<1) 를 그대로 적용하면서 누적해버려서
  // 전체 lane 높이 합이 100%보다 작아지고(= 아래쪽 빈 공간) 스크롤 시 공백이 보였습니다.
  // black/white "가중치"를 100%로 정규화하여 항상 꽉 차도록 만듭니다.
  const isBlack = (midiNote: number) => [1, 3, 6, 8, 10].includes(midiNote % 12);
  const weights: number[] = [];
  for (let i = 0; i < numLanes; i++) {
    const black = isBlack(i);
    weights.push(black ? blackKeyHeightRatio : 1);
  }
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);

  // 레인을 역순으로 계산 (피아노 키와 동일: 위쪽이 높은 음, 아래쪽이 낮은 음)
  // MIDI 127 (G9)이 위(top: 0), MIDI 0 (C-1)이 아래
  let currentTop = 0;
  for (let i = numLanes - 1; i >= 0; i--) {
    const midiNote = i; // 실제 MIDI 노트 번호 (127부터 0까지 역순)
    const isBlackKey = isBlack(midiNote);
    const laneHeight = (weights[i] / totalWeight) * totalHeight;

    lanes.push({
      index: midiNote,
      top: currentTop,
      height: laneHeight,
      isBlackKey,
    });

    currentTop += laneHeight;
  }
  
  // 부동소수점 오차로 인한 빈 공간 제거: 마지막 레인의 높이를 강제로 조정하여 정확히 100%를 채움
  // 마지막 레인(MIDI 0, C-1)이 항상 정확히 100%에 도달하도록 보장
  if (lanes.length > 0) {
    const lastLane = lanes[lanes.length - 1];
    // 마지막 레인의 bottom이 정확히 100%가 되도록 높이를 조정
    lastLane.height = totalHeight - lastLane.top;
  }
  
  return lanes;
}

/**
 * 음높이에 해당하는 레인을 반환합니다. 레인 범위를 벗어난 음높이면 undefined입니다.
 */
export function findLaneByPitch<T>(lanes: readonly T[], pitch: number): T | undefined {
  // 레인은 높은 음부터 담겨 있어 음높이로 바로 찾는다.
  return lanes[lanes.length - 1 - pitch];
}

/** 피아노 롤 픽셀 좌표의 노트 영역 */
export interface NoteRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const RESIZE_HANDLE_PX = 4;

/**
 * 누르기와 호버가 함께 쓰는 크기 조절 핸들 판정입니다.
 * 좁은 노트는 안쪽 핸들을 폭의 1/4로 줄여 가운데를 선택과 이동에 남기고,
 * 바깥 핸들은 다른 노트의 안쪽을 가져가지 않습니다.
 *
 * @param selected - 비어 있지 않으면 선택된 노트만 크기를 조절할 수 있습니다.
 * @param rectOf - 화면에 레인이 없는 노트는 null입니다.
 */
export function findResizeHandle(
  x: number,
  y: number,
  notes: readonly MidiNote[],
  selected: ReadonlySet<number>,
  rectOf: (note: MidiNote) => NoteRect | null,
): { index: number; side: 'left' | 'right' } | null {
  const inRow = (rect: NoteRect) => y >= rect.top && y <= rect.top + rect.height;
  let outer: { index: number; side: 'left' | 'right' } | null = null;

  for (const index of selected.size > 0 ? selected : notes.keys()) {
    const note = notes[index];
    const rect = note && rectOf(note);
    if (!rect || !inRow(rect)) continue;

    const right = rect.left + rect.width;
    const inner = Math.min(RESIZE_HANDLE_PX, rect.width / 4);
    if (x >= rect.left && x <= right) {
      if (x <= rect.left + inner) return { index, side: 'left' };
      if (x >= right - inner) return { index, side: 'right' };
    } else if (!outer && x >= rect.left - RESIZE_HANDLE_PX && x <= right + RESIZE_HANDLE_PX) {
      outer = { index, side: x < rect.left ? 'left' : 'right' };
    }
  }

  const coversPoint = (note: MidiNote) => {
    const rect = rectOf(note);
    return rect !== null && inRow(rect) && x >= rect.left && x <= rect.left + rect.width;
  };
  return outer && !notes.some(coversPoint) ? outer : null;
}

/**
 * 시간을 그리드 크기에 맞춰 퀀타이즈합니다.
 * 
 * @param time - 퀀타이즈할 시간 (초)
 * @param gridSize - 그리드 크기 (초)
 * @returns 퀀타이즈된 시간 (초)
 */
export function quantizeNote(time: number, gridSize: number): number {
  return Math.round(time / gridSize) * gridSize;
}

/**
 * 노트의 픽셀 위치를 계산합니다.
 * Tick 기반 노트 정보를 픽셀 좌표로 변환합니다.
 * 
 * @param note - MIDI 노트 (상대 tick 위치)
 * @param tempoMap - 템포 맵
 * @param timeSignature - 타임 시그니처
 * @param ppqn - PPQN
 * @param pixelsPerSecond - 초당 픽셀 수
 * @param lanes - 레인 위치 정보 배열
 * @param rectHeight - 컨테이너 높이 (픽셀)
 * @returns 노트의 픽셀 위치 정보
 */
export function calculateNotePixelPosition(
  note: MidiNote,
  tempoMap: TempoEvent[],
  timeSignature: [number, number],
  ppqn: number,
  pixelsPerSecond: number,
  lanes: Array<{ index: number; top: number; height: number; isBlackKey: boolean }>,
  rectHeight: number,
  partStartTick = 0
): { x: number; width: number; y: number; height: number; startTime: number; duration: number } | null {
  const noteStartTickRelative = note.startTick;
  const noteDurationTicks = note.durationTicks ?? 0;
  
  const { startTime: noteStartTime, duration: noteDuration } = createPartTimeMapper(tempoMap, timeSignature, ppqn, partStartTick).rangeToLocal(noteStartTickRelative, noteDurationTicks);
  
  const noteX = noteStartTime * pixelsPerSecond;
  const noteWidth = noteDuration * pixelsPerSecond;
  
  const lane = findLaneByPitch(lanes, note.note);
  
  if (!lane) return null;
  
  const noteY = (lane.top / 100) * rectHeight;
  const noteHeight = (lane.height / 100) * rectHeight;
  
  return {
    x: noteX,
    width: noteWidth,
    y: noteY,
    height: noteHeight,
    startTime: noteStartTime,
    duration: noteDuration,
  };
}

/**
 * 시간을 비트 단위로 스냅합니다 (BPM 및 타임 시그니처 기반).
 * 
 * @param time - 스냅할 시간 (초)
 * @param bpm - BPM
 * @param timeSignature - 타임 시그니처
 * @returns 스냅된 시간 (초)
 */
export function snapTimeToBeat(time: number, bpm: number, timeSignature: [number, number]): number {
  const beatUnit = timeSignature[1];
  const noteValueRatio = 4 / beatUnit;
  const secondsPerBeat = (60 / bpm) * noteValueRatio;
  return Math.round(time / secondsPerBeat) * secondsPerBeat;
}

/**
 * 그리기 도구로 만드는 노트의 범위를 파트 상대 Tick으로 구합니다.
 * dragTime이 null이면 클릭이므로 선택한 길이를 쓰고, 아니면 놓은 곳까지가 길이입니다.
 */
export function pencilNoteRange(
  mapper: ReturnType<typeof createPartTimeMapper>,
  startTime: number,
  dragTime: number | null,
  { lengthTicks, ppqn, quantize }: { lengthTicks: number; ppqn: number; quantize: boolean },
): { startTick: number; durationTicks: number } {
  // 퀀타이즈 격자는 선택한 길이이며 한 박(4분음표)보다 성기지 않게 둡니다.
  const step = Math.min(lengthTicks, ppqn);
  const raw = mapper.rangeToTicks(startTime, 0).startTick;
  const startTick = Math.max(0, quantize ? mapper.gridTick(raw, step, Math.floor) : raw);
  if (dragTime === null) return { startTick, durationTicks: lengthTicks };
  const end = mapper.rangeToTicks(Math.max(0, dragTime), 0).startTick;
  const endTick = quantize ? mapper.gridTick(end, step, Math.ceil) : end;
  const minimum = quantize ? step : Math.max(1, Math.round(ppqn / 8));
  return { startTick, durationTicks: Math.max(minimum, endTick - startTick) };
}

/**
 * 에디터를 열 때의 세로 스크롤 위치입니다. 노트가 있으면 노트의 가운데,
 * 빈 드럼 파트는 소리가 나는 범위, 그 밖의 빈 파트는 C4를 화면 가운데에 둡니다.
 */
export function initialScrollTop(
  pitches: readonly number[],
  drumRange: readonly [number, number] | null,
  contentHeight: number,
  viewHeight: number,
): number {
  const lanes = calculateLanePositions();
  const edges = (pitch: number) => {
    const lane = findLaneByPitch(lanes, clampPianoPitch(pitch))!;
    return { top: lane.top / 100 * contentHeight, bottom: (lane.top + lane.height) / 100 * contentHeight };
  };
  const clamp = (value: number) => Math.max(0, Math.min(contentHeight - viewHeight, value));
  let low = 60;
  let high = 60;
  if (pitches.length > 0) {
    low = pitches.reduce((a, b) => Math.min(a, b));
    high = pitches.reduce((a, b) => Math.max(a, b));
  } else if (drumRange) {
    [low, high] = drumRange;
  }
  const top = edges(high).top;
  const bottom = edges(low).bottom;
  // 빈 드럼 파트가 화면에 다 들어가지 않으면 킥과 스네어가 있는 아래쪽을 보여 줍니다.
  if (pitches.length === 0 && drumRange && bottom - top > viewHeight) return clamp(bottom - viewHeight);
  return clamp((top + bottom - viewHeight) / 2);
}

/**
 * 벨로시티 막대를 `delta`만큼 끌었을 때의 값. 항상 처음 값에서 계산하므로 한계에 걸렸다가
 * 되돌아오면 노트 사이의 차이가 되살아난다. 움직이지 않으면 처음 값을 그대로 둔다.
 */
export function dragVelocities(originals: ReadonlyMap<number, number>, delta: number): Map<number, number> {
  return new Map([...originals].map(([index, velocity]) =>
    [index, delta ? Math.max(1, Math.min(127, velocity + delta)) : velocity]));
}
