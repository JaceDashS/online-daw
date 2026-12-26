import { findMidiPartById, findTrackById } from '../projectState';
/**
 * Phase 5: Shared history facade
 *
 * 목표:
 * - noteHistory(파트별) + partHistory(프로젝트/파트레벨) 접근을 한곳으로 모아서
 *   import/사용 패턴을 정리한다.
 * - 테스트에서 전역 히스토리를 리셋할 수 있도록 reset API를 제공한다.
 * - Phase 5.3 완료: undo/redo API를 제공하여 히스토리 스택 직접 접근을 제거한다.
 */

import type { MidiNote, MidiPart } from '../../types/project';

// structuredClone은 전역 함수이므로 import 불필요

// ---------------------------------------------------------------------------
// Note-level history (per part)
// ---------------------------------------------------------------------------

export type MidiPartHistoryAction =
  | { scope: 'note'; type: 'addNote'; noteIndex?: number; note: MidiNote; partId: string }
  | { scope: 'note'; type: 'addMultipleNotes'; noteIndex?: number; notes: MidiNote[]; partId: string }
  | { scope: 'note'; type: 'removeNote'; note: MidiNote; partId: string; noteIndex: number }
  | { scope: 'note'; type: 'updateNote'; noteIndex: number; oldNote: MidiNote; newNote: Partial<MidiNote>; partId: string }
  | { scope: 'note'; type: 'updateMultipleNotes'; updates: Array<{ noteIndex: number; oldNote: MidiNote; newNote: Partial<MidiNote> }>; partId: string }
  | { scope: 'note'; type: 'splitNote'; noteIndex: number; originalNote: MidiNote; firstNote: MidiNote; secondNote: MidiNote; partId: string }
  | { scope: 'note'; type: 'mergeNotes'; noteIndices: number[]; originalNotes: Array<{ index: number; note: MidiNote }>; mergedNote: MidiNote; partId: string };

export type MidiPartHistory = {
  undoStack: MidiPartHistoryAction[];
  redoStack: MidiPartHistoryAction[];
};

// We re-export the existing noteHistory functions, but adapt action typing.
import * as noteHistory from './noteHistory';

export const getMidiPartHistory = (partId: string): MidiPartHistory => {
  // cast: underlying storage shape matches undoStack/redoStack arrays
  return noteHistory.getMidiPartHistory(partId) as unknown as MidiPartHistory;
};

export const addHistoryEntry = (partId: string, action: Omit<MidiPartHistoryAction, 'scope'> | MidiPartHistoryAction): void => {
  const normalized = ('scope' in action ? action : ({ ...action, scope: 'note' } as const)) as MidiPartHistoryAction;
  // strip scope before storing (keeps backward compatibility)
  const { scope: _scope, ...legacyAction } = normalized;
  noteHistory.addHistoryEntry(partId, legacyAction as noteHistory.MidiPartHistoryAction);
};

export const restoreNotesFromHistoryIndex = noteHistory.restoreNotesFromHistoryIndex;
export const cloneHistory = noteHistory.cloneHistory;
export const deleteHistory = noteHistory.deleteHistory;

// ---------------------------------------------------------------------------
// Part-level history (global)
// ---------------------------------------------------------------------------

export type MidiPartLevelAction =
  | ({ scope: 'part' } & partHistory.TimeSignatureAction)
  | ({ scope: 'part' } & partHistory.EditAction)
  | { scope: 'part'; type: 'group'; actions: MidiPartLevelAction[] }
  | { scope: 'part'; type: 'trimStart'; partId: string; delta: number; durationDelta: number }
  | { scope: 'part'; type: 'addPart'; part: MidiPart }
  | { scope: 'part'; type: 'removePart'; part: MidiPart }
  | { scope: 'part'; type: 'removeMultipleParts'; parts: MidiPart[] }
  | { scope: 'part'; type: 'updatePart'; partId: string; oldPart: MidiPart; newPart: Partial<MidiPart> }
  | { scope: 'part'; type: 'updateMultipleParts'; updates: Array<{ partId: string; oldPart: MidiPart; newPart: Partial<MidiPart> }> }
  | { scope: 'part'; type: 'splitPart'; originalPart: MidiPart; firstPart: MidiPart; secondPart: MidiPart }
  | { scope: 'part'; type: 'mergeParts'; originalParts: MidiPart[]; mergedPart: MidiPart }
  | { scope: 'part'; type: 'clonePart'; originalPartId: string; clonedPart: MidiPart }
  | { scope: 'part'; type: 'cloneMultipleParts'; clones: Array<{ originalPartId: string; clonedPart: MidiPart }> };

export type MidiPartLevelHistory = {
  undoStack: MidiPartLevelAction[];
  redoStack: MidiPartLevelAction[];
};

import * as partHistory from './partHistory';

export const getPartLevelHistory = (): MidiPartLevelHistory => {
  return partHistory.getPartLevelHistory() as unknown as MidiPartLevelHistory;
};

export const addPartLevelHistoryEntry = (action: Omit<MidiPartLevelAction, 'scope'> | MidiPartLevelAction): void => {
  const normalized = ('scope' in action ? action : ({ ...action, scope: 'part' } as const)) as MidiPartLevelAction;
  const { scope: _scope, ...legacyAction } = normalized;
  partHistory.addPartLevelHistoryEntry(legacyAction as partHistory.MidiPartLevelAction);
};

export const setFlushPendingHistoryCallback = partHistory.setFlushPendingHistoryCallback;
export const flushPendingHistory = partHistory.flushPendingHistory;

// ---------------------------------------------------------------------------
// Reset helpers (tests)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Undo/Redo API (Phase 5.3)
// ---------------------------------------------------------------------------

/**
 * 노트 레벨 언두를 실행합니다.
 * 히스토리 스택 관리와 액션 반환을 담당하며, 실제 상태 변경은 applyAction 콜백에서 처리합니다.
 * 
 * @param partId - 언두를 실행할 MIDI 파트의 ID
 * @param applyAction - 액션을 적용하는 콜백 함수
 * @returns 언두된 액션이 있으면 true, 없으면 false
 */
export const undoNoteLevel = (
  partId: string,
  applyAction: (action: MidiPartHistoryAction) => void | boolean
): boolean => {
  const history = getMidiPartHistory(partId);
  if (history.undoStack.length === 0) {
    return false;
  }

  const action = history.undoStack[history.undoStack.length - 1];
  if (applyAction(action) === false) return false;
  history.undoStack.pop();
  history.redoStack.push(action);
  return true;
};

/**
 * 노트 레벨 리두를 실행합니다.
 * 히스토리 스택 관리와 액션 반환을 담당하며, 실제 상태 변경은 applyAction 콜백에서 처리합니다.
 * 
 * @param partId - 리두를 실행할 MIDI 파트의 ID
 * @param applyAction - 액션을 적용하는 콜백 함수
 * @returns 리두된 액션이 있으면 true, 없으면 false
 */
export const redoNoteLevel = (
  partId: string,
  applyAction: (action: MidiPartHistoryAction) => void | boolean
): boolean => {
  const history = getMidiPartHistory(partId);
  if (history.redoStack.length === 0) {
    return false;
  }

  const action = history.redoStack[history.redoStack.length - 1];
  if (applyAction(action) === false) return false;
  history.redoStack.pop();
  history.undoStack.push(action);
  return true;
};

// Check the whole entry before replay so compound actions cannot partially apply.
function canReplayPartAction(action: MidiPartLevelAction, undo: boolean): boolean {
  let required: string[] = [];
  let restored: MidiPart[] = [];
  const validUpdate = (entry: { partId: string; oldPart: MidiPart; newPart: Partial<MidiPart> }) => {
    const live = findMidiPartById(entry.partId);
    const destination = 'trackId' in entry.newPart
      ? (undo ? entry.oldPart.trackId : entry.newPart.trackId)
      : live?.trackId;
    return !!live && !!findTrackById(live.trackId) && !!destination && !!findTrackById(destination);
  };
  switch (action.type) {
    case 'edit': return action.canApply(undo);
    case 'group': return action.actions.every(item => canReplayPartAction(item, undo));
    case 'trimStart': required = [action.partId]; break;
    case 'updatePart': return validUpdate(action);
    case 'updateMultipleParts': return action.updates.every(validUpdate);
    case 'addPart':
      if (undo) required = [action.part.id];
      else restored = [action.part];
      break;
    case 'removePart':
      if (undo) restored = [action.part];
      else required = [action.part.id];
      break;
    case 'removeMultipleParts':
      if (undo) restored = action.parts;
      else required = action.parts.map(part => part.id);
      break;
    case 'clonePart':
      if (undo) required = [action.clonedPart.id];
      else restored = [action.clonedPart];
      break;
    case 'cloneMultipleParts':
      if (undo) required = action.clones.map(clone => clone.clonedPart.id);
      else restored = action.clones.map(clone => clone.clonedPart);
      break;
    case 'splitPart':
      required = undo ? [action.firstPart.id, action.secondPart.id] : [action.originalPart.id];
      restored = undo ? [action.originalPart] : [action.firstPart, action.secondPart];
      break;
    case 'mergeParts':
      required = undo ? [action.mergedPart.id] : action.originalParts.map(part => part.id);
      restored = undo ? action.originalParts : [action.mergedPart];
      break;
  }
  return new Set(required).size === required.length
    && required.every(id => {
      const part = findMidiPartById(id);
      return !!part && !!findTrackById(part.trackId);
    })
    && new Set(restored.map(part => part.id)).size === restored.length
    && restored.every(part => !!findTrackById(part.trackId) && !findMidiPartById(part.id));
}

// Save what is about to disappear, not the content from when the action was first recorded.
function captureRemovedParts(action: MidiPartLevelAction, undo: boolean): MidiPartLevelAction {
  const capture = (part: MidiPart) => {
    const live = findMidiPartById(part.id);
    return live ? { ...structuredClone(live), historyIndex: getMidiPartHistory(part.id).undoStack.length } : part;
  };
  switch (action.type) {
    case 'group': return { ...action, actions: action.actions.map(item => captureRemovedParts(item, undo)) };
    case 'addPart': return undo ? { ...action, part: capture(action.part) } : action;
    case 'removePart': return undo ? action : { ...action, part: capture(action.part) };
    case 'removeMultipleParts': return undo ? action : { ...action, parts: action.parts.map(capture) };
    case 'splitPart': return undo
      ? { ...action, firstPart: capture(action.firstPart), secondPart: capture(action.secondPart) }
      : { ...action, originalPart: capture(action.originalPart) };
    case 'mergeParts': return undo
      ? { ...action, mergedPart: capture(action.mergedPart) }
      : { ...action, originalParts: action.originalParts.map(capture) };
    case 'clonePart': return undo ? { ...action, clonedPart: capture(action.clonedPart) } : action;
    case 'cloneMultipleParts': return undo
      ? { ...action, clones: action.clones.map(clone => ({ ...clone, clonedPart: capture(clone.clonedPart) })) }
      : action;
    default: return action;
  }
}

/**
 * 파트 레벨 언두를 실행합니다.
 * 히스토리 스택 관리와 액션 반환을 담당하며, 실제 상태 변경은 applyAction 콜백에서 처리합니다.
 * 
 * @param applyAction - 액션을 적용하는 콜백 함수
 * @param flushPending - 지연된 히스토리를 플러시할지 여부 (기본값: true)
 * @returns 언두된 액션이 있으면 true, 없으면 false
 */
export const undoPartLevel = (
  applyAction: (action: MidiPartLevelAction) => void,
  flushPending = true
): boolean => {
  // 지연된 히스토리가 있으면 즉시 추가
  if (flushPending) {
    flushPendingHistory();
  }
  
  const history = getPartLevelHistory();
  while (history.undoStack.length > 0) {
    const action = history.undoStack.pop()!;
    if (!canReplayPartAction(action, true)) continue;
    const redoAction = captureRemovedParts(action, true);
    applyAction(action);
    history.redoStack.push(redoAction);
    return true;
  }
  return false;
};

/**
 * 파트 레벨 리두를 실행합니다.
 * 히스토리 스택 관리와 액션 반환을 담당하며, 실제 상태 변경은 applyAction 콜백에서 처리합니다.
 * 
 * @param applyAction - 액션을 적용하는 콜백 함수
 * @returns 리두된 액션이 있으면 true, 없으면 false
 */
export const redoPartLevel = (
  applyAction: (action: MidiPartLevelAction) => void
): boolean => {
  const history = getPartLevelHistory();
  while (history.redoStack.length > 0) {
    const action = history.redoStack.pop()!;
    if (!canReplayPartAction(action, false)) continue;
    const undoAction = captureRemovedParts(action, false);
    applyAction(action);
    history.undoStack.push(undoAction);
    return true;
  }
  return false;
};

// ---------------------------------------------------------------------------
// Reset helpers (tests)
// ---------------------------------------------------------------------------

/**
 * 테스트를 위해 전역 히스토리를 초기화합니다.
 * (실서비스 코드에서는 사용하지 않는 것을 권장)
 */
export const resetAllHistoriesForTests = (): void => {
  noteHistory.resetNoteHistoryForTests();
  partHistory.resetPartHistoryForTests();
};

