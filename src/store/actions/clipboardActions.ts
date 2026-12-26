/**
 * 파트, 오디오 조각, 노트의 복사·잘라내기·붙여넣기·복제.
 * 클립보드는 앱 안에만 있고 참조가 아니라 사본을 보관하므로, 파트를 바꾸거나 에디터를 닫아도 남는다.
 * 동작 하나는 실행 취소 한 번이다.
 */

import type { AudioClip, MidiNote, MidiPart, Track } from '../../types/project';
import { clipSpan, collectSoundIds, isAudioTrack } from '../../domain/audio/audioClips';
import { setSoundUsage } from '../../core/sounds/soundStore';
import { showWarning } from '../../utils/toastStore';
import { getPartLevelHistory, groupPartHistory } from '../history/partHistory';
import { getAudioClips, newClipId } from './audioClipActions';
import { editAudioClips } from './userEdits';
import { getProject, findMidiPartById, findTrackById } from '../projectState';
import { addMidiParts, removeMultipleMidiParts } from '../midiPartActions';
import { addMultipleNotesToMidiPart, getMidiPartNotes, removeMultipleNotesFromMidiPart } from './noteActions';
import { cloneHistory } from '../history/noteHistory';
import { clipNoteTicks } from '../../domain/timing/clipNoteTicks';

let partClipboard: MidiPart[] = [];
/** 파트와 함께 고른 오디오 조각. 둘은 한 선택이고 한 클립보드이다. */
let clipClipboard: AudioClip[] = [];
/** 묶음의 시작을 0으로 둔 노트 */
let noteClipboard: MidiNote[] = [];

const newPartId = () => `part-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

function liveParts(partIds: Iterable<string>): MidiPart[] {
  const wanted = new Set(partIds);
  return getProject().midiParts.filter(part => wanted.has(part.id));
}

function liveClips(ids: Iterable<string>): AudioClip[] {
  const wanted = new Set(ids);
  return getAudioClips().filter(clip => wanted.has(clip.id));
}

const firstTick = (items: Array<{ startTick: number }>) => items.reduce((min, item) => Math.min(min, item.startTick), Infinity);
const lastTick = (items: Array<{ startTick: number; durationTicks: number }>) =>
  items.reduce((max, item) => Math.max(max, item.startTick + item.durationTicks), 0);

/**
 * 선택한 파트나 조각이 있을 때만 클립보드를 바꾼다. 여기부터의 `ids`에는 파트 ID와 조각 ID가 섞여 있다.
 */
export function copyParts(ids: Iterable<string>): boolean {
  const wanted = [...ids];
  const parts = liveParts(wanted);
  const clips = liveClips(wanted);
  if (!parts.length && !clips.length) return false;
  partClipboard = structuredClone(parts);
  clipClipboard = structuredClone(clips);
  return true;
}

export function removeSelection(ids: Iterable<string>): void {
  const wanted = [...ids];
  groupPartHistory(() => {
    const parts = liveParts(wanted);
    if (parts.length) removeMultipleMidiParts(parts.map(part => part.id));
    editAudioClips(liveClips(wanted).map(clip => ({ before: clip, after: null })));
  });
}

export function cutParts(ids: Iterable<string>): boolean {
  const wanted = [...ids];
  if (!copyParts(wanted)) return false;
  removeSelection(wanted);
  return true;
}

function addItems(parts: MidiPart[], clips: AudioClip[]): string[] {
  groupPartHistory(() => {
    if (parts.length) addMidiParts(parts);
    editAudioClips(clips.map(clip => ({ before: null, after: clip })));
  });
  return [...parts, ...clips].map(item => item.id);
}

/**
 * 가장 이른 것이 `atTick`에 오도록 간격을 유지해 붙여 넣는다. 원래 트랙이 없어진 것은
 * 선택한 트랙(종류가 맞지 않으면 그 종류의 첫 트랙)으로 간다. 겹침은 파트 이동처럼 허용한다.
 * @returns 새 ID
 */
export function pasteParts(atTick: number, selectedTrackId: string | null): string[] {
  if (!partClipboard.length && !clipClipboard.length) return [];
  const { tracks, audioFiles } = getProject();
  const selected = (selectedTrackId && findTrackById(selectedTrackId)) || undefined;
  const destination = (audio: boolean, original: string): string | undefined => {
    const fits = (track: Track | undefined) => !!track && isAudioTrack(track) === audio;
    return fits(findTrackById(original)) ? original : (fits(selected) ? selected : tracks.find(fits))?.id;
  };
  const sounds = new Set((audioFiles ?? []).map(sound => sound.id));
  const offset = Math.max(0, Math.round(atTick)) - firstTick([...partClipboard, ...clipClipboard]);
  const parts = partClipboard.flatMap(source => {
    const trackId = destination(false, source.trackId);
    if (!trackId) return [];
    const { historyIndex: _historyIndex, ...part } = structuredClone(source);
    return [{ ...part, id: newPartId(), startTick: part.startTick + offset, trackId }];
  });
  const clips = clipClipboard.flatMap(source => {
    const trackId = destination(true, source.trackId);
    if (!trackId || !sounds.has(source.soundId)) return [];
    return [{ ...source, id: newClipId(), startTick: source.startTick + offset, trackId }];
  });
  if (parts.length < partClipboard.length) showWarning('MIDI parts need an instrument track and were not pasted.');
  if (clips.length < clipClipboard.length) {
    showWarning('Audio clips need an audio track and their sound in this song, and were not pasted.');
  }
  return addItems(parts, clips);
}

/** 선택한 묶음 전체의 끝 뒤에 같은 간격으로 복제한다. 노트 히스토리도 함께 복제한다. */
export function duplicateParts(ids: Iterable<string>): string[] {
  const wanted = [...ids];
  const sources = liveParts(wanted);
  const sourceClips = liveClips(wanted);
  if (!sources.length && !sourceClips.length) return [];
  const project = getProject();
  const spans = [...sources, ...sourceClips.map(clip => clipSpan(project, clip))];
  const offset = lastTick(spans) - firstTick(spans);
  const parts = sources.map(source => {
    const part = { ...structuredClone(source), id: newPartId(), startTick: source.startTick + offset };
    cloneHistory(source.id, part.id);
    return part;
  });
  const clips = sourceClips.map(source => ({ ...source, id: newClipId(), startTick: source.startTick + offset }));
  return addItems(parts, clips);
}

// 저장할 때 남길 소리: 조각이 쓰는 것과 실행 취소·다시 실행·붙여넣기로 되살아날 수 있는 것
setSoundUsage(project => {
  const { undoStack, redoStack } = getPartLevelHistory();
  return collectSoundIds([project.audioClips, clipClipboard, undoStack, redoStack], new Set<string>());
});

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
  clipClipboard = [];
  noteClipboard = [];
}
