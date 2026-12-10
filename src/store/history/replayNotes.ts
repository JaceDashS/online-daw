import type { MidiNote } from '../../types/project';
import type { MidiPartHistoryAction } from './noteHistory';

export function sameNote(a: MidiNote | undefined, b: MidiNote): boolean {
  return !!a && a.note === b.note && a.startTick === b.startTick && a.durationTicks === b.durationTicks &&
    a.velocity === b.velocity && a.channel === b.channel && a.releaseVelocity === b.releaseVelocity;
}

/** Build the result off-store: a stale precondition cannot partially replay a compound edit. */
export function replayNotes(notes: MidiNote[], action: MidiPartHistoryAction, undo: boolean): MidiNote[] | null {
  const result = notes.slice();
  function replace(index: number, before: MidiNote[], after: MidiNote[]) {
    if (!Number.isInteger(index) || index < 0 || index > result.length ||
        !before.every((note, i) => sameNote(result[index + i], note))) return false;
    result.splice(index, before.length, ...after.map(note => ({ ...note })));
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
  return result;
}
