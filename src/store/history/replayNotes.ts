import type { MidiNote } from '../../types/project';
import type { MidiPartHistoryAction } from './noteHistory';

export function sameNote(a: MidiNote | undefined, b: MidiNote): boolean {
  return !!a && a.note === b.note && a.startTick === b.startTick && a.durationTicks === b.durationTicks &&
    a.velocity === b.velocity && a.channel === b.channel && a.releaseVelocity === b.releaseVelocity;
}

export interface NoteSplice {
  index: number;
  length: number;
  left?: MidiNote;
  right?: MidiNote;
  removed: MidiNote[];
  inserted: MidiNote[];
}

function sameBoundary(actual: MidiNote | undefined, expected: MidiNote | undefined) {
  return expected === undefined ? actual === undefined : sameNote(actual, expected);
}

export function applyNotePatch(notes: MidiNote[], splices: NoteSplice[]): MidiNote[] | null {
  if (!Array.isArray(splices) || !splices.length) return null;
  let result = notes.slice();
  for (const splice of splices) {
    if (!splice || !Array.isArray(splice.removed) || !Array.isArray(splice.inserted)) return null;
    const { index, length, left, right, removed, inserted } = splice;
    if (length !== result.length || !Number.isInteger(index) || index < 0 || index + removed.length > length ||
      !sameBoundary(result[index - 1], left) || !sameBoundary(result[index + removed.length], right) ||
      !removed.every((note, i) => note && sameNote(result[index + i], note)) ||
      !inserted.every(note => note && [note.note, note.velocity, note.startTick, note.durationTicks].every(Number.isFinite))) return null;
    result = result.slice(0, index).concat(inserted, result.slice(index + removed.length));
  }
  return result;
}

/** Build the result off-store: a stale precondition cannot partially replay a compound edit. */
export function replayNotes(notes: MidiNote[], action: MidiPartHistoryAction, undo: boolean): { notes: MidiNote[]; splices: NoteSplice[] } | null {
  let result = notes.slice();
  const splices: NoteSplice[] = [];
  function replace(index: number, before: MidiNote[], after: MidiNote[]) {
    if (!Number.isInteger(index) || index < 0 || index > result.length ||
        !before.every((note, i) => sameNote(result[index + i], note))) return false;
    splices.push(structuredClone({ index, length: result.length, left: result[index - 1],
      right: result[index + before.length], removed: before, inserted: after }));
    result = result.slice(0, index).concat(after.map(note => ({ ...note })), result.slice(index + before.length));
    return true;
  }
  switch (action.type) {
    case 'addNote':
    case 'addMultipleNotes': {
      const added = action.type === 'addNote' ? [action.note] : action.notes;
      let index = action.noteIndex;
      if (index === undefined) {
        index = result.length;
        if (undo) {
          index -= added.length;
          while (index >= 0 && !added.every((note, i) => sameNote(result[index! + i], note))) index--;
        }
      }
      if (!replace(index, undo ? added : [], undo ? [] : added)) return null;
      break;
    }
    case 'removeNote':
    case 'removeMultipleNotes': {
      const entries = action.type === 'removeNote' ? [action] : [...action.notes];
      entries.sort((a, b) => undo ? a.noteIndex - b.noteIndex : b.noteIndex - a.noteIndex);
      for (const { noteIndex, note } of entries) {
        if (!replace(noteIndex, undo ? [] : [note], undo ? [note] : [])) return null;
      }
      break;
    }
    case 'updateNote':
    case 'updateMultipleNotes': {
      const entries = action.type === 'updateNote' ? [action] : [...action.updates];
      if (undo) entries.reverse();
      for (const { noteIndex, oldNote, newNote } of entries) {
        const edited = { ...oldNote, ...newNote };
        if (!replace(noteIndex, [undo ? edited : oldNote], [undo ? oldNote : edited])) return null;
      }
      break;
    }
    case 'splitNote': {
      const split = [action.firstNote, action.secondNote];
      if (!replace(action.noteIndex, undo ? split : [action.originalNote], undo ? [action.originalNote] : split)) return null;
      break;
    }
    case 'mergeNotes': {
      const entries = [...action.originalNotes].sort((a, b) => a.index - b.index);
      const index = entries[0].index;
      if (undo) {
        if (!replace(index, [action.mergedNote], [])) return null;
        for (const item of entries) if (!replace(item.index, [], [item.note])) return null;
      } else {
        for (const item of entries.reverse()) if (!replace(item.index, [item.note], [])) return null;
        if (!replace(index, [], [action.mergedNote])) return null;
      }
      break;
    }
  }
  return { notes: result, splices };
}
