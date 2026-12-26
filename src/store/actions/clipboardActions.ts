/**
 * 파트와 노트의 복사·잘라내기·붙여넣기·복제.
 * 클립보드는 앱 안에만 있고 참조가 아니라 사본을 보관하므로, 파트를 바꾸거나 에디터를 닫아도 남는다.
 * 동작 하나는 실행 취소 한 번이다.
 */

import type { MidiNote, MidiPart } from '../../types/project';
import { getProject, findMidiPartById, findTrackById } from '../projectState';
import { addMidiParts, removeMultipleMidiParts } from '../midiPartActions';
import { addMultipleNotesToMidiPart, getMidiPartNotes, removeMultipleNotesFromMidiPart } from './noteActions';
import { cloneHistory } from '../history/noteHistory';
import { clipNoteTicks } from '../../domain/timing/clipNoteTicks';

let partClipboard: MidiPart[] = [];
/** 묶음의 시작을 0으로 둔 노트 */
let noteClipboard: MidiNote[] = [];

const newPartId = () => `part-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

function liveParts(partIds: Iterable<string>): MidiPart[] {
  const wanted = new Set(partIds);
  return getProject().midiParts.filter(part => wanted.has(part.id));
}

const firstTick = (items: Array<{ startTick: number }>) => items.reduce((min, item) => Math.min(min, item.startTick), Infinity);
const lastTick = (items: Array<{ startTick: number; durationTicks: number }>) =>
  items.reduce((max, item) => Math.max(max, item.startTick + item.durationTicks), 0);

/** 선택한 파트가 있을 때만 클립보드를 바꾼다. */
export function copyParts(partIds: Iterable<string>): boolean {
  const parts = liveParts(partIds);
  if (parts.length) partClipboard = structuredClone(parts);
  return parts.length > 0;
}

export function cutParts(partIds: Iterable<string>): boolean {
  const ids = [...partIds];
  if (!copyParts(ids)) return false;
  removeMultipleMidiParts(ids);
  return true;
}

/**
 * 가장 이른 파트가 `atTick`에 오도록 간격을 유지해 붙여 넣는다. 원래 트랙이 없어진 파트는
 * 모두 선택한 트랙(없으면 첫 트랙)으로 간다. 겹침은 파트 이동처럼 허용한다.
 * @returns 새 파트 ID
 */
export function pasteParts(atTick: number, selectedTrackId: string | null): string[] {
  const fallback = (selectedTrackId && findTrackById(selectedTrackId)) || getProject().tracks[0];
  if (!partClipboard.length || !fallback) return [];
  const offset = Math.max(0, Math.round(atTick)) - firstTick(partClipboard);
  const parts = partClipboard.map(source => {
    const { historyIndex: _historyIndex, ...part } = structuredClone(source);
    return {
      ...part, id: newPartId(), startTick: part.startTick + offset,
      trackId: findTrackById(part.trackId) ? part.trackId : fallback.id,
    };
  });
  addMidiParts(parts);
  return parts.map(part => part.id);
}

/** 선택한 묶음 전체의 끝 뒤에 같은 간격으로 복제한다. 노트 히스토리도 함께 복제한다. */
export function duplicateParts(partIds: Iterable<string>): string[] {
  const sources = liveParts(partIds);
  if (!sources.length) return [];
  const offset = lastTick(sources) - firstTick(sources);
  const parts = sources.map(source => {
    const part = { ...structuredClone(source), id: newPartId(), startTick: source.startTick + offset };
    cloneHistory(source.id, part.id);
    return part;
  });
  addMidiParts(parts);
  return parts.map(part => part.id);
}

// ---------------------------------------------------------------------------
// ノート
// ---------------------------------------------------------------------------

export interface NoteInsert {
  /** 추가한 노트의 인덱스 */
  indices: number[];
  notes: MidiNote[];
  /** 파트 끝을 넘어서 추가하지 못한 수 */
  skipped: number;
}

/** 파트 안에서 들리는 구간만 다룬다. 트림으로 숨은 노트는 선택해도 따라오지 않는다. */
function audibleNotes(partId: string, indices: Iterable<number>): MidiNote[] {
  const part = findMidiPartById(partId);
  if (!part) return [];
  return [...indices].sort((a, b) => a - b).flatMap(index => {
    const note = part.notes[index];
    const span = note && clipNoteTicks(note.startTick, note.durationTicks, part.durationTicks);
    return span ? [{ ...note, ...span }] : [];
  });
}

export function audibleNoteIndices(partId: string): number[] {
  const part = findMidiPartById(partId);
  if (!part) return [];
  return part.notes.flatMap((note, index) =>
    clipNoteTicks(note.startTick, note.durationTicks, part.durationTicks) ? [index] : []);
}

export function copyNotes(partId: string, indices: Iterable<number>): boolean {
  const notes = audibleNotes(partId, indices);
  if (!notes.length) return false;
  const start = firstTick(notes);
  noteClipboard = notes.map(note => ({ ...note, startTick: note.startTick - start }));
  return true;
}

export function cutNotes(partId: string, indices: Iterable<number>): boolean {
  const audible = new Set(audibleNoteIndices(partId));
  const picked = [...indices].filter(index => audible.has(index));
  if (!copyNotes(partId, picked)) return false;
  removeMultipleNotesFromMidiPart(partId, picked);
  return true;
}

function insertNotes(partId: string, notes: MidiNote[]): NoteInsert {
  const part = findMidiPartById(partId);
  if (!part) return { indices: [], notes: [], skipped: 0 };
  const fitting = notes.filter(note => note.startTick + note.durationTicks <= part.durationTicks);
  const first = getMidiPartNotes(partId).length;
  if (fitting.length) addMultipleNotesToMidiPart(partId, fitting);
  return { indices: fitting.map((_, i) => first + i), notes: fitting, skipped: notes.length - fitting.length };
}

/**
 * 묶음이 `atTick`에서 시작하도록 붙여 넣는다. 끝을 넘으면 노트 이동처럼 묶음 전체를 파트 안으로
 * 당기고, 파트보다 긴 묶음은 들어가는 노트만 추가해 나머지 수를 알린다.
 */
export function pasteNotes(partId: string, atTick: number): NoteInsert {
  const part = findMidiPartById(partId);
  if (!part) return { indices: [], notes: [], skipped: 0 };
  const start = Math.max(0, Math.min(Math.round(atTick), part.durationTicks - lastTick(noteClipboard)));
  return insertNotes(partId, noteClipboard.map(note => ({ ...note, startTick: note.startTick + start })));
}

/** 선택한 묶음의 끝 뒤에 복제한다. 원본 위에 겹치지 않도록 당기지 않는다. */
export function duplicateNotes(partId: string, indices: Iterable<number>): NoteInsert {
  const notes = audibleNotes(partId, indices);
  if (!notes.length) return { indices: [], notes: [], skipped: 0 };
  const offset = lastTick(notes) - firstTick(notes);
  return insertNotes(partId, notes.map(note => ({ ...note, startTick: note.startTick + offset })));
}

export const skippedNotesMessage = (count: number) =>
  `${count} ${count === 1 ? 'note' : 'notes'} did not fit before the end of the clip and ${count === 1 ? 'was' : 'were'} not added.`;

/** 테스트가 서로의 클립보드를 보지 않게 비운다. */
export function clearClipboardForTests(): void {
  partClipboard = [];
  noteClipboard = [];
}
