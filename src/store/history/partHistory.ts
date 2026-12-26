/**
 * 파트 레벨 히스토리 관리
 * 파트 추가, 삭제, 이동, 리사이즈, 스플릿, 머지, 복제 등의 작업을 관리합니다.
 */

import type { MidiPart } from '../../types/project';

/** 박자를 바꾸기 전의 값을 기억해 반올림 손실 없이 되돌린다. */
export interface TickOriginals {
  objects: WeakMap<object, object>;
  values: Map<string, object>;
}
export type TimeSignatureAction =
  { type: 'timeSignature'; from: [number, number]; to: [number, number]; originals: TickOriginals };

/**
 * 트랙·템포·믹서 같은 설정 편집. 되돌리는 방법은 기록한 쪽이 가진다.
 * `data`의 trackId는 트랙이 새 ID로 복원될 때 함께 바뀐다.
 */
export interface EditAction {
  type: 'edit';
  data: unknown;
  /** 피아노 롤에서 이 편집을 되돌릴 수 있는 파트와, 그때의 노트 기록 위치 */
  editorPart?: { partId: string; noteDepth: number };
  /** false이면 대상이 사라졌거나 그 뒤에 다른 곳에서 바뀐 것이므로 건너뛴다. */
  canApply(undo: boolean): boolean;
  apply(undo: boolean): void;
}

// 이벤트 디스플레이 히스토리 액션 타입 (파트 추가, 삭제, 이동, 리사이즈, 스플릿, 머지, 복제 등. 노트 편집은 제외)
export type MidiPartLevelAction =
  | TimeSignatureAction
  | EditAction
  /** 파트와 오디오 조각처럼 여러 기록이 한 번의 조작일 때 */
  | { type: 'group'; actions: MidiPartLevelAction[] }
  | { type: 'trimStart'; partId: string; delta: number; durationDelta: number }
  | { type: 'addPart'; part: MidiPart }
  | { type: 'removePart'; part: MidiPart }
  | { type: 'removeMultipleParts'; parts: MidiPart[] }
  | { type: 'updatePart'; partId: string; oldPart: MidiPart; newPart: Partial<MidiPart> }
  | { type: 'updateMultipleParts'; updates: Array<{ partId: string; oldPart: MidiPart; newPart: Partial<MidiPart> }> }
  | { type: 'splitPart'; originalPart: MidiPart; firstPart: MidiPart; secondPart: MidiPart }
  | { type: 'mergeParts'; originalParts: MidiPart[]; mergedPart: MidiPart }
  | { type: 'clonePart'; originalPartId: string; clonedPart: MidiPart }
  | { type: 'cloneMultipleParts'; clones: Array<{ originalPartId: string; clonedPart: MidiPart }> };

export type MidiPartLevelHistory = {
  undoStack: MidiPartLevelAction[];
  redoStack: MidiPartLevelAction[];
};

// 이벤트 디스플레이 히스토리 (파트 레벨 작업용: 파트 추가, 삭제, 이동, 리사이즈, 스플릿, 머지, 복제 등. 노트 편집 언두와 별개)
const midiPartLevelHistory: MidiPartLevelHistory = {
  undoStack: [],
  redoStack: [],
};

import { HISTORY_CONSTANTS } from '../../constants/ui';

const MAX_PART_LEVEL_HISTORY = HISTORY_CONSTANTS.MAX_PART_LEVEL_HISTORY;

// 지연된 히스토리를 즉시 추가하는 콜백 (EventDisplay에서 설정)
let flushPendingHistoryCallback: (() => void) | null = null;
let projectGeneration = 0;

export const getHistoryGeneration = () => projectGeneration;

export function clearProjectPartHistory(): void {
  projectGeneration++;
  midiPartLevelHistory.undoStack.length = 0;
  midiPartLevelHistory.redoStack.length = 0;
}

/**
 * 파트 레벨 히스토리 가져오기
 */
export function getPartLevelHistory(): MidiPartLevelHistory {
  return midiPartLevelHistory;
}

/**
 * 파트 레벨 히스토리에 액션 추가
 */
export function addPartLevelHistoryEntry(action: MidiPartLevelAction, generation = projectGeneration): void {
  if (generation !== projectGeneration) return;
  midiPartLevelHistory.undoStack.push(action);
  midiPartLevelHistory.redoStack.length = 0; // Redo 스택 초기화
  if (midiPartLevelHistory.undoStack.length > MAX_PART_LEVEL_HISTORY) {
    midiPartLevelHistory.undoStack.shift();
  }
}

/** `work`가 남긴 기록들을 실행 취소 한 번으로 묶습니다. */
export function groupPartHistory<T>(work: () => T): T {
  // 앞 조작의 늦은 기록(파트 끌기)이 묶음에 들어가지 않게 먼저 남깁니다.
  flushPendingHistory();
  const stack = midiPartLevelHistory.undoStack;
  const mark = stack[stack.length - 1];
  try {
    return work();
  } finally {
    const from = mark ? stack.lastIndexOf(mark) + 1 : 0;
    if ((!mark || from > 0) && stack.length - from > 1) stack.push({ type: 'group', actions: stack.splice(from) });
  }
}

/**
 * 지연된 히스토리 플러시 콜백 설정
 */
export function setFlushPendingHistoryCallback(callback: (() => void) | null): void {
  flushPendingHistoryCallback = callback;
}

/**
 * 지연된 히스토리 즉시 플러시
 */
export function flushPendingHistory(): void {
  if (flushPendingHistoryCallback) {
    flushPendingHistoryCallback();
  }
}

/**
 * 삭제한 트랙은 새 ID로 복원하므로, 남아 있는 모든 기록이 새 ID를 가리키게 한다.
 * 노트, 컨트롤 변경, 피치 벤드에는 트랙 ID가 없어 훑지 않는다.
 */
export function remapHistoryTrackId(from: string, to: string, extra?: unknown): void {
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    if (record.trackId === from) record.trackId = to;
    for (const key in record) {
      if (key !== 'notes' && key !== 'controlChanges' && key !== 'pitchBends') visit(record[key]);
    }
  };
  visit(midiPartLevelHistory.undoStack);
  visit(midiPartLevelHistory.redoStack);
  visit(extra);
}

/**
 * 히스토리 엔트리 준비 (드래그 등에서 사용)
 * 이 함수는 projectStore에서 구현되어야 함 (currentProject 접근 필요)
 * 여기서는 타입만 export
 */
export type PrepareHistoryEntriesInput = Array<{ partId: string; updates: Partial<MidiPart> }>;
export type PrepareHistoryEntriesOutput = Array<{ partId: string; oldPart: MidiPart; newPart: Partial<MidiPart> }>;

// ---------------------------------------------------------------------------
// Reset helper (tests)
// ---------------------------------------------------------------------------
/**
 * 테스트를 위해 파트 히스토리를 초기화합니다.
 * 프로덕션 코드에서 직접 호출하지 마세요.
 */
export function resetPartHistoryForTests(): void {
  clearProjectPartHistory();
  flushPendingHistoryCallback = null;
}
