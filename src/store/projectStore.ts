import { replayNotes } from './history/replayNotes';
import type { Effect, MidiPart, LegacyPart } from '../types/project';
import {
  getMidiPartHistory,
  restoreNotesFromHistoryIndex,
  type MidiPartHistoryAction
} from './history/noteHistory';
import {
  addPartLevelHistoryEntry,
  setFlushPendingHistoryCallback,
  getPartLevelHistory
} from './history/partHistory';
import {
  undoNoteLevel,
  redoNoteLevel,
  undoPartLevel,
  redoPartLevel
} from './history/history';
import { 
  measureToTicksPure,
  ticksToMeasurePure,
  secondsToTicksPure,
  ticksToSecondsPure,
  createSimpleTiming,
  getBpm,
  getTimeSignature
} from '../utils/midiTickUtils';
import { 
  getPpqn as getPpqnFromTiming
} from '../domain/timing/timingUtils';
import { addMidiPart, removeMidiPart, updateMidiPart, updateMultipleMidiParts, trimMidiPartStart } from './midiPartActions';
import { getProject } from './projectState';
import type { MidiPartLevelAction } from './history/history';
import { notifyProjectChange, notifyMidiNoteChange } from './projectEvents';



// 초기 프로젝트 상태
// initialProject는 projectState.ts로 이동되었습니다.
// getProject()와 setProject()를 사용하세요.

// 히스토리 관련 타입과 함수는 history/ 디렉토리로 이동됨
// 타입 재export
export type { MidiPartHistoryAction, MidiPartHistory } from './history/noteHistory';
export type { MidiPartLevelAction, MidiPartLevelHistory } from './history/partHistory';


/**
 * 프로젝트 변경 이벤트 타입 (Discriminated Union)
 * Publisher-Subscriber 패턴을 사용하여 프로젝트 변경을 구독자에게 알립니다.
 */
export type ProjectChangeEvent = 
  | { type: 'locator' }
  | { type: 'bpm'; bpm: number }
  | { type: 'timeSignature'; timeSignature: [number, number] }
  | { type: 'master'; changes: { volume?: number; pan?: number; effects?: Effect[] } }
  | { type: 'track'; trackId?: string }
  | { type: 'midiPart'; partId?: string };

export { subscribeToTrackChanges, subscribeToProjectChanges } from './projectEvents';
export { addTodo, getTodos, moveTodo, removeTodo, renameTodo, setTodoCompleted } from './actions/todoActions';

// ============================================================================
// 트랙 관련 함수들 (trackActions.ts로 이동됨)
// ============================================================================
// P1 리팩토링: 트랙 관련 액션들을 trackActions.ts로 분리
// 아래 함수들은 trackActions.ts에서 re-export됩니다.
export {
  addTrack,
  removeTrack,
  updateTrack,
  findTrack,
  assertTrack,
  addEffectToTrack,
  removeEffectFromTrack,
  updateEffectInTrack,
  reorderEffectsInTrack
} from './actions/trackActions';
export type { TrackChangeEvent } from './actions/trackActions';

// ============================================================================
// 프로젝트 설정 관련 함수들 (projectActions.ts로 이동됨)
// ============================================================================
// P1 리팩토링: 프로젝트 설정 액션들을 projectActions.ts로 통합
// 아래 함수들은 projectActions.ts에서 re-export됩니다.
export {
  updateBpm,
  updateTimeSignature,
  updateMasterVolume,
  updateMasterPan,
  setExportRangeMeasure,
  getExportRangeMeasure,
  addEffectToMaster,
  removeEffectFromMaster,
  updateEffectInMaster,
  reorderEffectsInMaster
} from './projectActions';
import { applyTimeSignatureChange } from './projectActions';

// getProject와 setProject는 projectState.ts로 이동되었습니다.
export { getProject, setProject } from './projectState';

// findMidiPart는 midiPartActions.ts에서 re-export됩니다.

/**
 * 파트가 존재하는지 확인하고 타입을 단언합니다.
 * 파트가 없으면 에러를 던집니다.
 * 
 * @param part - 확인할 파트 (undefined일 수 있음)
 * @param partId - 에러 메시지에 포함할 파트 ID (선택)
 * @throws {Error} 파트가 없을 경우
 */
export function assertPart(part: MidiPart | undefined, partId?: string): asserts part is MidiPart {
  if (!part) {
    throw new Error(`Part not found${partId ? `: ${partId}` : ''}`);
  }
}






// 트랙 이펙터 관련 함수들은 trackActions.ts에서 re-export됩니다.
// 마스터 이펙터 관련 함수들은 projectActions.ts에서 re-export됩니다.

/**
 * 마디 기반 정보를 시간(초)으로 변환합니다.
 * 내부적으로 Tick 변환을 사용합니다 (SMF 표준 정합, 호환성 레이어).
 * 
 * @param measureStart - 시작 마디 위치 (정수 부분 = 마디 번호, 소수 부분 = 마디 내 위치 비율)
 * @param measureDuration - 마디 단위 길이 (소수 가능)
 * @param bpm - BPM (Beats Per Minute) - 하위 호환성을 위해 유지되지만 사용되지 않음 (SSOT: 전역 프로젝트에서 가져옴)
 * @param timeSignature - 타임 시그니처 [beatsPerMeasure, beatUnit] - 하위 호환성을 위해 유지되지만 사용되지 않음 (SSOT: 전역 프로젝트에서 가져옴)
 * @returns 변환된 시간 정보 { startTime: 초, duration: 초 }
 * 
 * @remarks
 * - SSOT: BPM과 timeSignature는 전역 프로젝트에서 자동으로 가져옵니다.
 * - 파라미터는 하위 호환성을 위해 유지되지만 무시됩니다.
 * 
 * @example
 * ```ts
 * // 전역 프로젝트의 BPM과 timeSignature 사용 (SSOT)
 * const { startTime, duration } = measureToTime(2.5, 1.0, 120, [4, 4]);
 * // startTime: 5.0초, duration: 2.0초
 * ```
 */
export const measureToTime = (measureStart: number, measureDuration: number, _bpm: number, _timeSignature: [number, number]): { startTime: number; duration: number } => {
  // 프로젝트에서 timing 정보 가져오기
  const project = getProject();
  const timing = project.timing || createSimpleTiming(
    getBpm(project),
    getTimeSignature(project)
  );
  const timeSignature = getTimeSignature(project);
  const ppqn = getPpqnFromTiming(project);
  
  // 순수 함수 버전 사용
  const { startTick, durationTicks } = measureToTicksPure(measureStart, measureDuration, timeSignature, ppqn);
  return ticksToSecondsPure(startTick, durationTicks, timing.tempoMap, timeSignature, ppqn);
};

/**
 * 시간(초)을 마디 기반 정보로 변환합니다.
 * 내부적으로 Tick 변환을 사용합니다 (SMF 표준 정합, 호환성 레이어).
 * 
 * @param startTime - 시작 시간 (초)
 * @param duration - 길이 (초)
 * @param bpm - BPM (Beats Per Minute) - 하위 호환성을 위해 유지되지만 사용되지 않음 (SSOT: 전역 프로젝트에서 가져옴)
 * @param timeSignature - 타임 시그니처 [beatsPerMeasure, beatUnit] - 하위 호환성을 위해 유지되지만 사용되지 않음 (SSOT: 전역 프로젝트에서 가져옴)
 * @returns 변환된 마디 정보 { measureStart: 마디, measureDuration: 마디 }
 * 
 * @remarks
 * - SSOT: BPM과 timeSignature는 전역 프로젝트에서 자동으로 가져옵니다.
 * - 파라미터는 하위 호환성을 위해 유지되지만 무시됩니다.
 * 
 * @example
 * ```ts
 * // 전역 프로젝트의 BPM과 timeSignature 사용 (SSOT)
 * const { measureStart, measureDuration } = timeToMeasure(5.0, 2.0, 120, [4, 4]);
 * // measureStart: 2.5, measureDuration: 1.0
 * ```
 */
export const timeToMeasure = (startTime: number, duration: number, _bpm: number, _timeSignature: [number, number]): { measureStart: number; measureDuration: number } => {
  // 프로젝트에서 timing 정보 가져오기
  const project = getProject();
  const timing = project.timing || createSimpleTiming(
    getBpm(project),
    getTimeSignature(project)
  );
  const timeSignature = getTimeSignature(project);
  const ppqn = getPpqnFromTiming(project);
  
  // 순수 함수 버전 사용
  const { startTick, durationTicks } = secondsToTicksPure(startTime, duration, timing.tempoMap, timeSignature, ppqn);
  return ticksToMeasurePure(startTick, durationTicks, timeSignature, ppqn);
};

// ============================================================================
// MIDI 파트 관련 함수들 (midiPartActions.ts로 이동됨)
// ============================================================================
// Phase 4 리팩토링: MIDI 파트 관련 액션들을 midiPartActions.ts로 분리
// 아래 함수들은 midiPartActions.ts에서 re-export됩니다.
export {
  addMidiPart,
  removeMidiPart,
  updateMidiPart,
  findMidiPart,
  removeMultipleMidiParts,
  updateMultipleMidiParts,
  trimMidiPartStart,
  preparePartLevelHistoryEntries,
  splitMidiPart,
  mergeMidiParts,
  cloneMidiPart,
  cloneMultipleMidiParts
} from './midiPartActions';

// 파트 레벨 히스토리 관련 함수 재export
export { addPartLevelHistoryEntry, setFlushPendingHistoryCallback };

// 노트 히스토리 관련 함수 재export
export { getMidiPartHistory };

// ============================================================================
// 노트 관련 함수들 (noteActions.ts로 이동됨)
// ============================================================================
// P1 리팩토링: 노트 관련 액션들을 noteActions.ts로 분리
// 아래 함수들은 noteActions.ts에서 re-export됩니다.
export {
  getMidiPartNotes,
  addNoteToMidiPart,
  updateNoteInMidiPart,
  addMultipleNotesToMidiPart,
  removeNoteFromMidiPart,
  removeMultipleNotesFromMidiPart,
  splitNote,
  mergeNotes,
  resizeNote,
  clampNoteGroupOffset,
  updateMultipleNotesInMidiPart
} from './actions/noteActions';

/**
 * MIDI 파트를 지정된 위치에서 분할합니다.
 * Tick 기반으로 작동하며, measure 파라미터는 호환성을 위해 유지됩니다 (SMF 표준 정합).
 * 
 * @param partId - 분할할 MIDI 파트의 ID
 * @param splitMeasurePosition - 분할 위치 (파트 기준 상대 마디 위치, 0 ~ part.durationTicks를 measure로 변환한 값)
 * @returns 분할된 두 파트의 ID { firstPartId, secondPartId } 또는 null (실패 시)
 * 
 * @remarks
 * - splitMeasurePosition은 파트 내부 위치여야 합니다 (0과 part.durationTicks를 measure로 변환한 값 사이).
 * - 분할 위치를 넘어가는 노트는 클리핑되어 양쪽 파트에 포함됩니다.
 * - 내부적으로 Tick 기반으로 계산하여 정밀도를 보장합니다.
 * - 히스토리에 하나의 액션으로 기록됩니다.
 * - 원본 파트는 삭제되고 두 개의 새 파트가 생성됩니다.
 */
// splitMidiPart는 위의 export 섹션에서 re-export됩니다.

/**
 * 여러 MIDI 파트를 하나로 병합합니다.
 * 
 * @param partIds - 병합할 MIDI 파트 ID 배열 (최소 2개 필요)
 * @returns 병합된 파트의 ID { mergedPartId } 또는 null (실패 시)
 * 
 * @remarks
 * - 같은 트랙에 속한 파트만 병합 가능합니다.
 * - startTick 기준으로 정렬되어 가장 왼쪽 파트가 기준이 됩니다.
 * - 모든 노트는 기준 파트 기준으로 상대 위치가 변환됩니다.
 * - 히스토리에 하나의 액션으로 기록됩니다.
 * - 원본 파트들은 삭제되고 새 병합 파트가 생성됩니다.
 */
// mergeMidiParts는 위의 export 섹션에서 re-export됩니다.

/**
 * MIDI 파트의 노트 레벨 언두를 실행합니다.
 * 
 * @param partId - 언두를 실행할 MIDI 파트의 ID
 * 
 * @remarks
 * - 노트 레벨 히스토리에서 마지막 액션을 되돌립니다.
 * - 지원하는 액션: addNote, addMultipleNotes, removeNote, updateNote, updateMultipleNotes, splitNote, mergeNotes
 * - 히스토리가 비어있으면 아무 작업도 수행하지 않습니다.
 * - Phase 5.3: history.undoNoteLevel API를 사용하여 히스토리 스택 직접 접근 제거
 */
function replayPartNotes(partId: string, undo: boolean): void {
  const part = getProject().midiParts.find(p => p.id === partId);
  if (!part) return;
  const replay = undo ? undoNoteLevel : redoNoteLevel;
  replay(partId, (action: MidiPartHistoryAction) => {
    const next = replayNotes(part.notes, action, undo);
    if (!next) return false;
    part.notes = next.notes;
    notifyMidiNoteChange({ type: 'patch', partId, splices: next.splices });
    notifyProjectChange({ type: 'midiPart', partId });
    return true;
  });
}

/** 마지막 파트 기록이 이 파트에 넣은 녹음이고 그 뒤에 노트를 고치지 않았는가 */
function isRecordingOnTop(partId: string, undo: boolean): boolean {
  const { undoStack, redoStack } = getPartLevelHistory();
  const top = (undo ? undoStack : redoStack).at(-1);
  return top?.type === 'edit' && top.editorPart?.partId === partId
    && top.editorPart.noteDepth === getMidiPartHistory(partId).undoStack.length;
}

export const undoMidiPart = (partId: string): void =>
  isRecordingOnTop(partId, true) ? undoMidiPartLevel() : replayPartNotes(partId, true);
export const redoMidiPart = (partId: string): void =>
  isRecordingOnTop(partId, false) ? redoMidiPartLevel() : replayPartNotes(partId, false);

// setExportRangeMeasure와 getExportRangeMeasure는 projectActions.ts에서 re-export됩니다.

function partReplayChanges(recorded: Partial<MidiPart>, changed: Partial<MidiPart>): Partial<MidiPart> {
  const values = recorded as Partial<LegacyPart>;
  const keys = changed as Partial<LegacyPart>;
  const result: Partial<MidiPart> = {};
  const project = getProject();
  if ('startTick' in keys || 'measureStart' in keys) {
    result.startTick = values.startTick ?? measureToTicksPure(values.measureStart ?? 0, 0, getTimeSignature(project), getPpqnFromTiming(project)).startTick;
  }
  if ('durationTicks' in keys || 'measureDuration' in keys) {
    result.durationTicks = values.durationTicks ?? measureToTicksPure(0, values.measureDuration ?? 0, getTimeSignature(project), getPpqnFromTiming(project)).durationTicks;
  }
  if ('trackId' in keys) result.trackId = recorded.trackId;
  if ('controlChanges' in keys) result.controlChanges = structuredClone(recorded.controlChanges);
  if ('pitchBends' in keys) result.pitchBends = structuredClone(recorded.pitchBends);
  return result;
}

function restorePart(snapshot: MidiPart): void {
  const part = structuredClone(snapshot);
  if (!Array.isArray(part.notes)) {
    // Older history entries may carry only the editor history position.
    part.notes = restoreNotesFromHistoryIndex(part.id, part.historyIndex ?? getMidiPartHistory(part.id).undoStack.length);
  }
  addMidiPart(part, true);
}

function undoPartAction(action: MidiPartLevelAction): void {
  switch (action.type) {
  case 'group':
    [...action.actions].reverse().forEach(undoPartAction);
    break;
  case 'edit':
    action.apply(true);
    break;
  case 'timeSignature':
    applyTimeSignatureChange(action, true);
    break;
  case 'trimStart': {
    const part = getProject().midiParts.find(p => p.id === action.partId);
    if (part) trimMidiPartStart(part.id, part.startTick + action.delta, part.durationTicks - action.durationDelta, true);
    break;
  }
  case 'addPart':
    // 파트 추가의 undo는 파트 삭제
    removeMidiPart(action.part.id, true);
    break;
  case 'removePart': {
    // 파트 삭제의 undo는 파트 추가 (히스토리 상태를 사용하여 노트 복원)
    restorePart(action.part);
    break;
  }
  case 'removeMultipleParts':
    // 여러 파트 삭제의 undo는 여러 파트 추가 (히스토리 상태를 사용하여 노트 복원)
    action.parts.forEach(partData => {
      restorePart(partData);
    });
    break;
  case 'updatePart':
    updateMidiPart(action.partId, partReplayChanges(action.oldPart, action.newPart), true);
    break;
  case 'updateMultipleParts':
    updateMultipleMidiParts(action.updates.map(entry => ({
      partId: entry.partId,
      updates: partReplayChanges(entry.oldPart, entry.newPart),
    })), true);
    break;
  case 'splitPart': {
    // 스플릿의 undo는 원본 파트 복원 (두 파트 삭제하고 원본 추가)
    const firstPartId = action.firstPart.id;
    const secondPartId = action.secondPart.id;
    removeMidiPart(firstPartId, true);
    removeMidiPart(secondPartId, true);
    // 원본 파트 복원 시 히스토리에서 노트 상태 복원
    restorePart(action.originalPart);
    break;
  }
  case 'mergeParts': {
    // 머지의 undo는 원본 파트들 복원 (머지된 파트 삭제하고 원본들 추가)
    const mergedPartId = action.mergedPart.id;
    removeMidiPart(mergedPartId, true);
    action.originalParts.forEach(restorePart);
    break;
  }
  case 'clonePart':
    // 복제의 undo는 복제본 삭제
    removeMidiPart(action.clonedPart.id, true);
    break;
  case 'cloneMultipleParts':
    // 다중 복제의 undo는 모든 복제본 삭제
    action.clones.forEach(clone => {
      removeMidiPart(clone.clonedPart.id, true);
    });
    break;
  }
}

/**
 * 이벤트 디스플레이 히스토리(파트 레벨) 언두를 실행합니다.
 * 
 * @remarks
 * - 파트 레벨 히스토리에서 마지막 액션을 되돌립니다.
 * - 지원하는 액션: addPart, removePart, removeMultipleParts, updatePart, updateMultipleParts, splitPart, mergeParts, clonePart, cloneMultipleParts
 * - 지연된 히스토리가 있으면 즉시 추가됩니다.
 * - 파트 삭제 시 historyIndex를 사용하여 노트 상태를 복원합니다.
 * - Phase 5.3: history.undoPartLevel API를 사용하여 히스토리 스택 직접 접근 제거
 */
export const undoMidiPartLevel = (): void => {
  undoPartLevel(undoPartAction);
};

function redoPartAction(action: MidiPartLevelAction): void {
  switch (action.type) {
  case 'group':
    action.actions.forEach(redoPartAction);
    break;
  case 'edit':
    action.apply(false);
    break;
  case 'timeSignature':
    applyTimeSignatureChange(action);
    break;
  case 'trimStart': {
    const part = getProject().midiParts.find(p => p.id === action.partId);
    if (part) trimMidiPartStart(part.id, part.startTick - action.delta, part.durationTicks + action.durationDelta, true);
    break;
  }
  case 'addPart': {
    // 파트 추가의 redo는 파트를 다시 추가 (action.part.historyIndex를 사용하여 노트 상태 복원)
    restorePart(action.part);
    break;
  }
  case 'removePart':
    // 파트 삭제
    removeMidiPart(action.part.id, true);
    break;
  case 'removeMultipleParts':
    // 여러 파트 삭제
    action.parts.forEach(partData => {
      removeMidiPart(partData.id, true);
    });
    break;
  case 'updatePart':
    updateMidiPart(action.partId, partReplayChanges(action.newPart, action.newPart), true);
    break;
  case 'updateMultipleParts':
    updateMultipleMidiParts(action.updates.map(entry => ({
      partId: entry.partId,
      updates: partReplayChanges(entry.newPart, entry.newPart),
    })), true);
    break;
  case 'splitPart': {
    // 스플릿 (원본 삭제하고 두 파트 추가)
    removeMidiPart(action.originalPart.id, true);
    // 첫 번째 파트 추가 시 히스토리 복원
    restorePart(action.firstPart);
    // 두 번째 파트 추가 시 히스토리 복원
    restorePart(action.secondPart);
    break;
  }
  case 'mergeParts': {
    // 머지 (원본들 삭제하고 머지된 파트 추가)
    action.originalParts.forEach(part => removeMidiPart(part.id, true));
    // 머지된 파트 추가 시 히스토리 복원
    restorePart(action.mergedPart);
    break;
  }
  case 'clonePart': {
    // 복제의 redo는 파트를 다시 추가 (히스토리 맵에서 현재 히스토리 상태를 확인하여 노트 상태 복원)
    restorePart(action.clonedPart);
    break;
  }
  case 'cloneMultipleParts': {
    // 다중 복제의 redo는 모든 복제본을 다시 추가 (히스토리 맵에서 현재 히스토리 상태를 확인하여 노트 상태 복원)
    action.clones.forEach(clone => {
      restorePart(clone.clonedPart);
    });
    break;
  }
  }
}

/**
 * 이벤트 디스플레이 히스토리(파트 레벨) 리두를 실행합니다.
 * 
 * @remarks
 * - 파트 레벨 히스토리에서 마지막 언두된 액션을 다시 실행합니다.
 * - 지원하는 액션: addPart, removePart, removeMultipleParts, updatePart, updateMultipleParts, splitPart, mergeParts, clonePart, cloneMultipleParts
 * - 리두 스택이 비어있으면 아무 작업도 수행하지 않습니다.
 * - 파트 추가 시 historyIndex를 사용하여 노트 상태를 복원합니다.
 * - Phase 5.3: history.redoPartLevel API를 사용하여 히스토리 스택 직접 접근 제거
 */
export const redoMidiPartLevel = (): void => {
  redoPartLevel(redoPartAction);
};
