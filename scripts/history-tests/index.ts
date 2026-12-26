#!/usr/bin/env tsx
/**
 * Phase 5: History regression tests
 *
 * 목표:
 * - split/merge undo/redo 시퀀스 회귀 방지
 * - historyIndex 기반 노트 복원(파트 add/remove undo/redo) 회귀 방지
 *
 * 실행:
 * - npx tsx scripts/history-tests/index.ts
 */

import { buildPlaybackEvents } from '../../src/core/audio/buildPlaybackEvents';
import { exportProjectToMidiFile } from '../../src/core/midi/MidiExporter';
import assert from 'node:assert/strict';

import type { MidiNote, MidiPart, Project, Track } from '../../src/types/project';
import { createSimpleTiming } from '../../src/utils/midiTickUtils';
import { subscribeToMidiPartChanges, subscribeToMidiNoteChanges, type MidiPartChangeEvent, type MidiNoteChangeEvent } from '../../src/store/projectEvents';
import { applyNotePatch } from '../../src/store/history/replayNotes';

import {
  setProject,
  addMidiPart,
  findMidiPart,
  addNoteToMidiPart,
  undoMidiPartLevel,
  redoMidiPartLevel,
  splitMidiPart,
  mergeMidiParts,
  removeMidiPart,
  updateNoteInMidiPart,
  getProject,
  undoMidiPart,
  redoMidiPart,
  mergeNotes,
  updateMidiPart,
  updateMultipleMidiParts,
  trimMidiPartStart,
  removeTrack,
  cloneMidiPart,
  cloneMultipleMidiParts,
  removeMultipleMidiParts,
  updateMultipleNotesInMidiPart,
  clampNoteGroupOffset,
  updateTimeSignature,
  removeNoteFromMidiPart,
} from '../../src/store/projectStore';

import { cloneHistory, getMidiPartHistory } from '../../src/store/history/noteHistory';
import type { MidiPartHistoryAction } from '../../src/store/history/noteHistory';
import { undoPartLevel, redoPartLevel } from '../../src/store/history/history';
import type { MidiPartLevelAction } from '../../src/store/history/partHistory';
import { setFlushPendingHistoryCallback } from '../../src/store/history/partHistory';
import { resetAllHistoriesForTests } from '../../src/store/history/history';
import { addPartLevelHistoryEntry, getHistoryGeneration, getPartLevelHistory } from '../../src/store/history/partHistory';
import { findMidiPartsByTrackId } from '../../src/store/projectState';

import {
  editTrack, editBpm, editMasterVolume, editMasterPan, editEffects, editTimeSignature,
  addTracksByUser, removeTrackByUser, setEditPointer,
} from '../../src/store/actions/userEdits';
import {
  addTrack, updateTrack, addEffectToTrack, removeEffectFromTrack, updateEffectInTrack, reorderEffectsInTrack,
  updateBpm, updateMasterVolume, addEffectToMaster,
} from '../../src/store/projectStore';

type TestFn = () => void;

let testCount = 0;
let passCount = 0;
let failCount = 0;

function test(name: string, fn: TestFn) {
  testCount += 1;
  try {
    fn();
    passCount += 1;
    console.log(`✓ ${name}`);
  } catch (err) {
    failCount += 1;
    console.error(`✗ ${name}`);
    console.error(`  ${(err as Error).message}`);
  }
}

function makeBaseProject(): Project {
  const track: Track = {
    id: 'track-1',
    name: 'Track 1',
    instrument: 'piano',
    volume: 1,
    pan: 0,
    effects: [],
    solo: false,
    mute: false,
    mutedBySolo: false,
  };

  return {
    version: 2,
    timing: createSimpleTiming(120, [4, 4]),
    tracks: [track],
    midiParts: [],
    masterVolume: 1,
    masterPan: 0,
    masterEffects: [],
  };
}

function resetState() {
  resetAllHistoriesForTests();
  setProject(makeBaseProject(), true);
}

console.log('History tests (Phase 5)\n');
console.log('='.repeat(60));

test('deleted track history cannot restore orphan parts and saved projects reload', () => {
  for (const moved of [false, true]) {
    resetState();
    const project = makeBaseProject();
    project.tracks.push({ ...project.tracks[0], id: 'track-2' });
    setProject(project, true);
    addMidiPart({ id: 'p', trackId: 'track-1', startTick: 0, durationTicks: 960, notes: [] }, true);
    if (moved) updateMidiPart('p', { trackId: 'track-2' });
    else removeMidiPart('p');
    removeTrack('track-1');
    undoMidiPartLevel();
    assert.equal(findMidiPart('p')?.trackId, moved ? 'track-2' : undefined);
    assert.equal(getPartLevelHistory().redoStack.length, 0);
    const saved = JSON.stringify(getProject());
    assert.doesNotThrow(() => setProject(JSON.parse(saved), true));
  }
});

test('stale undo and redo skip to unrelated valid history without moving invalid entries', () => {
  for (const redo of [false, true]) {
    resetState();
    const project = makeBaseProject();
    project.tracks.push({ ...project.tracks[0], id: 'track-2' });
    setProject(project, true);
    addMidiPart({ id: 'valid', trackId: 'track-2', startTick: 0, durationTicks: 960, notes: [] }, true);
    addMidiPart({ id: 'stale', trackId: 'track-1', startTick: 0, durationTicks: 960, notes: [] }, true);
    updateMidiPart('valid', { startTick: 100 });
    updateMidiPart('stale', { startTick: 200 });
    if (redo) {
      undoMidiPartLevel();
      undoMidiPartLevel();
      // Put the stale redo on top so replay must skip it before the valid edit.
      getPartLevelHistory().redoStack.reverse();
    }
    removeTrack('track-1');
    if (redo) redoMidiPartLevel();
    else undoMidiPartLevel();
    assert.equal(findMidiPart('valid')?.startTick, redo ? 100 : 0);
    assert.equal(findMidiPart('stale'), undefined);
    assert.equal((redo ? getPartLevelHistory().undoStack : getPartLevelHistory().redoStack).length, 1);
  }
});

test('compound stale history is rejected before any part mutation in either direction', () => {
  const part = (id: string, trackId = 'track-1'): MidiPart =>
    ({ id, trackId, startTick: 0, durationTicks: 960, notes: [] });
  const p = part('p');
  const q = part('q');
  const missing = part('missing', 'deleted');
  const entries: MidiPartLevelAction[] = [
    { type: 'addPart', part: missing },
    { type: 'removePart', part: missing },
    { type: 'removeMultipleParts', parts: [p, missing] },
    { type: 'clonePart', originalPartId: p.id, clonedPart: missing },
    { type: 'cloneMultipleParts', clones: [{ originalPartId: p.id, clonedPart: q }, { originalPartId: p.id, clonedPart: missing }] },
    { type: 'trimStart', partId: missing.id, delta: 10, durationDelta: -10 },
    { type: 'updatePart', partId: p.id, oldPart: missing, newPart: { trackId: 'deleted' } },
    { type: 'updateMultipleParts', updates: [
      { partId: p.id, oldPart: p, newPart: { startTick: 100 } },
      { partId: missing.id, oldPart: missing, newPart: { startTick: 100 } },
    ] },
    { type: 'splitPart', originalPart: missing, firstPart: p, secondPart: q },
    { type: 'mergeParts', originalParts: [p, missing], mergedPart: q },
  ];
  for (const action of entries) {
    for (const redo of [false, true]) {
      resetState();
      addMidiPart(structuredClone(p), true);
      addMidiPart(structuredClone(q), true);
      const history = getPartLevelHistory();
      (redo ? history.redoStack : history.undoStack).push(structuredClone(action));
      const before = JSON.stringify(getProject());
      const apply = () => assert.fail(`Invalid ${action.type} reached replay`);
      assert.equal(redo ? redoPartLevel(apply) : undoPartLevel(apply), false);
      assert.equal(JSON.stringify(getProject()), before);
      assert.equal(history.undoStack.length + history.redoStack.length, 0);
    }
  }
});

test('restoration rejects duplicate part IDs and delayed entries for deleted tracks', () => {
  resetState();
  const part: MidiPart = { id: 'p', trackId: 'track-1', startTick: 0, durationTicks: 960, notes: [] };
  addMidiPart(structuredClone(part), true);
  addPartLevelHistoryEntry({ type: 'removePart', part });
  undoMidiPartLevel();
  assert.equal(getProject().midiParts.length, 1);
  assert.equal(getPartLevelHistory().redoStack.length, 0);
  removeTrack('track-1');
  setFlushPendingHistoryCallback(() => {
    setFlushPendingHistoryCallback(null);
    addPartLevelHistoryEntry({ type: 'removePart', part });
  });
  undoMidiPartLevel();
  assert.equal(findMidiPart('p'), undefined);
  assert.equal(getPartLevelHistory().undoStack.length, 0);
  assert.equal(getPartLevelHistory().redoStack.length, 0);
  assert.doesNotThrow(() => setProject(JSON.parse(JSON.stringify(getProject())), true));
});

for (const batch of [false, true]) {
  test(`${batch ? 'batch' : 'single'} part clone preserves complete independent notes through undo/redo`, () => {
    resetState();
    const notes: MidiNote[] = [
      { note: 60, velocity: 100, startTick: 120, durationTicks: 240, channel: 9, releaseVelocity: 37 },
      { note: 64, velocity: 80, startTick: 480, durationTicks: 120 },
    ];
    const sourceIds = batch ? ['source-a', 'source-b'] : ['source-a'];
    for (const id of sourceIds) {
      addMidiPart({ id, trackId: 'track-1', startTick: 0, durationTicks: 1920,
        notes: structuredClone(notes) }, true);
      updateNoteInMidiPart(id, 0, { velocity: 100 });
    }
    const cloneIds = batch
      ? cloneMultipleMidiParts(sourceIds.map(partId => ({ partId, newMeasureStart: 2 })))
      : [cloneMidiPart(sourceIds[0], 2)!];
    assert.equal(cloneIds.length, sourceIds.length);
    for (let i = 0; i < cloneIds.length; i++) {
      const source = findMidiPart(sourceIds[i])!;
      const clone = findMidiPart(cloneIds[i])!;
      assert.notEqual(clone.id, source.id);
      assert.notEqual(clone.startTick, source.startTick);
      assert.deepEqual(clone.notes, notes);
      assert.notEqual(clone.notes, source.notes);
      clone.notes.forEach((note, index) => assert.notEqual(note, source.notes[index]));
      assert.equal(Object.hasOwn(clone.notes[1], 'channel'), false);
      assert.equal(Object.hasOwn(clone.notes[1], 'releaseVelocity'), false);
      updateNoteInMidiPart(clone.id, 0, { channel: 3, releaseVelocity: 11 });
      assert.deepEqual(source.notes, notes);
      undoMidiPart(clone.id);
      assert.deepEqual(clone.notes, notes);
      redoMidiPart(clone.id);
      assert.equal(clone.notes[0].channel, 3);
      undoMidiPart(clone.id);
    }
    undoMidiPartLevel();
    cloneIds.forEach(id => assert.equal(findMidiPart(id), undefined));
    sourceIds.forEach(id => assert.deepEqual(findMidiPart(id)?.notes, notes));
    redoMidiPartLevel();
    cloneIds.forEach(id => assert.deepEqual(findMidiPart(id)?.notes, notes));
  });
}

test('cloned note history owns nested snapshots in undo and redo stacks', () => {
  resetState();
  const note: MidiNote = { note: 60, velocity: 100, startTick: 0, durationTicks: 240,
    channel: 9, releaseVelocity: 37 };
  const actions: MidiPartHistoryAction[] = [
    { type: 'addNote', partId: 'source', note },
    { type: 'addMultipleNotes', partId: 'source', notes: [note] },
    { type: 'removeNote', partId: 'source', noteIndex: 0, note },
    { type: 'removeMultipleNotes', partId: 'source', notes: [{ noteIndex: 0, note }] },
    { type: 'updateNote', partId: 'source', noteIndex: 0, oldNote: note, newNote: { channel: 2 } },
    { type: 'updateMultipleNotes', partId: 'source', updates: [{ noteIndex: 0, oldNote: note, newNote: { channel: 2 } }] },
    { type: 'splitNote', partId: 'source', noteIndex: 0, originalNote: note, firstNote: note, secondNote: note },
    { type: 'mergeNotes', partId: 'source', noteIndices: [0], originalNotes: [{ index: 0, note }], mergedNote: note },
  ];
  const source = getMidiPartHistory('source');
  source.undoStack = structuredClone(actions);
  source.redoStack = structuredClone(actions);
  cloneHistory('source', 'target');
  const target = getMidiPartHistory('target');
  function assertIndependent(original: unknown, cloned: unknown): void {
    if (original === null || typeof original !== 'object') return;
    assert.notEqual(cloned, original);
    for (const [key, value] of Object.entries(original)) {
      if (key !== 'partId') assertIndependent(value, (cloned as Record<string, unknown>)[key]);
    }
  }
  for (const stack of ['undoStack', 'redoStack'] as const) {
    assert.deepEqual(target[stack], actions.map(action => ({ ...action, partId: 'target' })));
    assertIndependent(source[stack], target[stack]);
  }
  const clonedAdd = target.undoStack[0];
  assert.equal(clonedAdd.type, 'addNote');
  if (clonedAdd.type === 'addNote') clonedAdd.note.releaseVelocity = 1;
  assert.deepEqual(source.undoStack, actions);
});

test('historyIndex restore: add empty part -> add note -> undo addPart -> redo addPart keeps notes', () => {
  resetState();

  const part: MidiPart = {
    id: 'part-1',
    trackId: 'track-1',
    startTick: 0,
    durationTicks: 480 * 4,
    notes: [],
  };
  addMidiPart(part, false);

  const note: MidiNote = { note: 60, velocity: 100, startTick: 0, durationTicks: 240 };
  addNoteToMidiPart('part-1', note, false);

  // Undo part-level addPart => part removed
  undoMidiPartLevel();
  assert.equal(findMidiPart('part-1'), undefined);

  // Redo => part re-added, notes restored from noteHistory via historyIndex
  redoMidiPartLevel();
  const restored = findMidiPart('part-1');
  assert.ok(restored, 'Expected part to be restored');
  assert.equal(restored.notes.length, 1);
  assert.equal(restored.notes[0].note, 60);
  assert.equal(restored.notes[0].startTick, 0);
});

test('delete/undo restores imported notes and redo captures intervening edits', () => {
  resetState();
  const part: MidiPart = {
    id: 'import', trackId: 'track-1', startTick: 50, durationTicks: 960,
    controlChanges: [{ controller: 64, value: 127, tick: 12, channel: 2 }],
    notes: [{ note: 62, velocity: 73, releaseVelocity: 39, channel: 2, startTick: 0, durationTicks: 80 }],
  };
  addMidiPart(part, true);
  removeMidiPart(part.id);
  undoMidiPartLevel();
  assert.deepEqual(findMidiPart(part.id)?.notes, part.notes);
  assert.deepEqual(findMidiPart(part.id)?.controlChanges, part.controlChanges);
  updateNoteInMidiPart(part.id, 0, { velocity: 91 });
  redoMidiPartLevel();
  undoMidiPartLevel();
  assert.equal(findMidiPart(part.id)?.notes[0].velocity, 91);
});

test('project replacement isolates note and deferred part history; same-object refresh preserves it', () => {
  resetState();
  const part = { id: 'shared', trackId: 'track-1', startTick: 0, durationTicks: 960,
    notes: [{ note: 60, velocity: 80, startTick: 0, durationTicks: 480 }] };
  addMidiPart(part);
  updateNoteInMidiPart(part.id, 0, { note: 65 });
  const generation = getHistoryGeneration();
  setProject(getProject(), true);
  assert.equal(getHistoryGeneration(), generation);
  assert.equal(getPartLevelHistory().undoStack.length, 1);
  const next = structuredClone(getProject());
  next.midiParts[0].notes[0].note = 81;
  setProject(next, true);
  addPartLevelHistoryEntry({ type: 'addPart', part }, generation);
  undoMidiPart(part.id);
  undoMidiPartLevel();
  redoMidiPartLevel();
  assert.equal(findMidiPart(part.id)?.notes[0].note, 81);
  assert.equal(getPartLevelHistory().undoStack.length, 0);
});

test('single and batch replay maintain both ownership indexes and explicit pedal clears', () => {
  const project = makeBaseProject();
  project.tracks.push({ ...project.tracks[0], id: 'b' });
  setProject(project, true);
  addMidiPart({ id: 'p', trackId: 'track-1', startTick: 0, durationTicks: 960, notes: [] }, true);
  const cc = [{ controller: 64, value: 127, tick: 10 }];
  for (const batch of [false, true]) {
    const updates = { trackId: 'b', startTick: 100, controlChanges: cc };
    if (batch) updateMultipleMidiParts([{ partId: 'p', updates }]);
    else updateMidiPart('p', updates);
    undoMidiPartLevel();
    assert.equal(findMidiPartsByTrackId('track-1')[0]?.id, 'p');
    assert.equal(findMidiPartsByTrackId('b').length, 0);
    assert.equal(findMidiPart('p')?.controlChanges, undefined);
    redoMidiPartLevel();
    assert.deepEqual(findMidiPartsByTrackId('b')[0]?.controlChanges, cc);
    assert.equal(findMidiPartsByTrackId('track-1').length, 0);
    undoMidiPartLevel();
  }
});

test('trim and independent note history keep absolute note and CC positions', () => {
  resetState();
  addMidiPart({ id: 'p', trackId: 'track-1', startTick: 480, durationTicks: 1440,
    notes: [{ note: 60, velocity: 80, startTick: 240, durationTicks: 480 }],
    controlChanges: [{ tick: 200, controller: 64, value: 127, channel: 2 }] }, true);
  trimMidiPartStart('p', 600, 1320);
  const part = findMidiPart('p')!;
  const absolute = () => [part.startTick + part.notes[0].startTick, part.startTick + part.controlChanges![0].tick];
  assert.deepEqual(absolute(), [720, 680]);
  updateNoteInMidiPart('p', 0, { startTick: 150 });
  undoMidiPartLevel();
  assert.deepEqual(absolute(), [750, 680]);
  undoMidiPart('p');
  assert.deepEqual(absolute(), [720, 680]);
  redoMidiPartLevel();
  assert.deepEqual(absolute(), [720, 680]);
});

test('noncontiguous merge replay preserves order, unrelated notes and the full nested span', () => {
  resetState();
  const notes = [[60, 240, 60], [71, 100, 80], [60, 0, 960]].map(([note, startTick, durationTicks]) =>
    ({ note, startTick, durationTicks, velocity: 80, channel: 2 }));
  addMidiPart({ id: 'p', trackId: 'track-1', startTick: 0, durationTicks: 960, notes: structuredClone(notes) }, true);
  mergeNotes('p', [2, 0, 2]);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(findMidiPart('p')?.notes.map(n => [n.note, n.durationTicks]), [[60, 960], [71, 80]]);
    undoMidiPart('p');
    assert.deepEqual(findMidiPart('p')?.notes, notes);
    redoMidiPart('p');
  }
});

test('undo unison insertion retains the original channel and verifies stale indices', () => {
  resetState();
  const n = { note: 60, startTick: 0, durationTicks: 480, velocity: 80, channel: 1 };
  addMidiPart({ id: 'p', trackId: 'track-1', startTick: 0, durationTicks: 960, notes: [n] }, true);
  addNoteToMidiPart('p', { ...n, channel: 5 });
  assert.equal(mergeNotes('p', [0, 1]), null);
  undoMidiPart('p');
  assert.deepEqual(findMidiPart('p')?.notes, [n]);
  redoMidiPart('p');
  updateNoteInMidiPart('p', 1, { velocity: 50 }, true);
  undoMidiPart('p');
  assert.equal(findMidiPart('p')?.notes.length, 2);
});

test('splitPart undo/redo keeps original notes', () => {
  resetState();

  const part: MidiPart = {
    id: 'part-split',
    trackId: 'track-1',
    startTick: 0,
    durationTicks: 480 * 4,
    notes: [{ note: 60, velocity: 100, startTick: 0, durationTicks: 480 * 2 }],
  };
  addMidiPart(part, true); // skipHistory: avoid addPart interfering
  // record split history itself is handled inside splitMidiPart

  const result = splitMidiPart('part-split', 0.5);
  assert.ok(result, 'Expected splitMidiPart to succeed');
  const { firstPartId, secondPartId } = result!;

  assert.equal(findMidiPart('part-split'), undefined, 'Original part should be removed');
  assert.ok(findMidiPart(firstPartId), 'First split part should exist');
  assert.ok(findMidiPart(secondPartId), 'Second split part should exist');

  undoMidiPartLevel();
  const restoredOriginal = findMidiPart('part-split');
  assert.ok(restoredOriginal, 'Original part should be restored after undo');
  assert.equal(findMidiPart(firstPartId), undefined);
  assert.equal(findMidiPart(secondPartId), undefined);
  assert.equal(restoredOriginal.notes.length, 1);

  redoMidiPartLevel();
  assert.equal(findMidiPart('part-split'), undefined);
  assert.ok(findMidiPart(firstPartId));
  assert.ok(findMidiPart(secondPartId));
});

test('merging trimmed clips preserves playback, exported bytes and hidden undo data', () => {
  resetState();
  const note = (pitch: number, startTick: number, durationTicks: number) =>
    ({ note: pitch, velocity: 80, channel: 2, releaseVelocity: 20, startTick, durationTicks });
  const parts = [
    { id: 'a', trackId: 'track-1', startTick: 20, durationTicks: 100,
      notes: [note(60, -20, 40), note(61, 80, 50), note(62, 101, 30)] },
    { id: 'b', trackId: 'track-1', startTick: 200, durationTicks: 100, notes: [note(65, 0, 20)] },
  ];
  for (const part of parts) addMidiPart(part, true);
  const audible = () => buildPlaybackEvents(getProject()).map(e => [e.note.note, e.startTime, e.duration]);
  const before = audible();
  const midi = exportProjectToMidiFile(getProject());
  assert.ok(mergeMidiParts(['b', 'a']));
  assert.deepEqual(audible(), before);
  assert.deepEqual(exportProjectToMidiFile(getProject()), midi);
  undoMidiPartLevel();
  assert.deepEqual(findMidiPart('a')?.notes, parts[0].notes);
  redoMidiPartLevel();
  assert.deepEqual(exportProjectToMidiFile(getProject()), midi);
});

test('mergeParts undo/redo restores originals and keeps notes', () => {
  resetState();

  const partA: MidiPart = {
    id: 'part-a',
    trackId: 'track-1',
    startTick: 0,
    durationTicks: 480 * 2,
    notes: [{ note: 60, velocity: 100, startTick: 0, durationTicks: 240 }],
  };
  const partB: MidiPart = {
    id: 'part-b',
    trackId: 'track-1',
    startTick: 480 * 2,
    durationTicks: 480 * 2,
    notes: [{ note: 64, velocity: 100, startTick: 0, durationTicks: 240 }],
  };

  addMidiPart(partA, true);
  addMidiPart(partB, true);

  const mergeResult = mergeMidiParts(['part-a', 'part-b']);
  assert.ok(mergeResult, 'Expected mergeMidiParts to succeed');
  const mergedPartId = mergeResult!.mergedPartId;

  assert.equal(findMidiPart('part-a'), undefined);
  assert.equal(findMidiPart('part-b'), undefined);
  const merged = findMidiPart(mergedPartId);
  assert.ok(merged);
  assert.equal(merged.notes.length, 2, 'Merged part should contain both notes');

  undoMidiPartLevel();
  const restoredA = findMidiPart('part-a');
  const restoredB = findMidiPart('part-b');
  assert.ok(restoredA);
  assert.ok(restoredB);
  assert.equal(findMidiPart(mergedPartId), undefined);
  assert.equal(restoredA.notes.length, 1);
  assert.equal(restoredB.notes.length, 1);

  redoMidiPartLevel();
  assert.equal(findMidiPart('part-a'), undefined);
  assert.equal(findMidiPart('part-b'), undefined);
  assert.ok(findMidiPart(mergedPartId));
});

function capturePartEvents() {
  const events: MidiPartChangeEvent[] = [];
  const stop = subscribeToMidiPartChanges(event => events.push(structuredClone(event)));
  return { events, stop };
}

test('deleting several clips reports every removal, and undo and redo report them too', () => {
  resetState();
  for (const id of ['a', 'b', 'c']) addMidiPart({ id, trackId: 'track-1', startTick: 0, durationTicks: 480, notes: [] }, true);
  const { events, stop } = capturePartEvents();
  try {
    const seen = () => events.splice(0).map(e => `${e.type}:${e.type === 'add' ? e.part.id : e.partId}`);
    removeMultipleMidiParts(['a', 'b', 'missing']);
    assert.deepEqual(seen(), ['remove:a', 'remove:b']);
    undoMidiPartLevel();
    assert.deepEqual(seen(), ['add:a', 'add:b']);
    redoMidiPartLevel();
    assert.deepEqual(seen(), ['remove:a', 'remove:b']);
  } finally { stop(); }
});

test('a part update that replaces notes reports the new notes', () => {
  resetState();
  addMidiPart({ id: 'p', trackId: 'track-1', startTick: 0, durationTicks: 480, notes: [] }, true);
  const { events, stop } = capturePartEvents();
  try {
    const notes = [{ note: 60, velocity: 100, startTick: 0, durationTicks: 240 }];
    updateMidiPart('p', { notes }, true);
    assert.deepEqual(events, [{ type: 'update', partId: 'p', changes: { notes } }]);
  } finally { stop(); }
});

test('a group note edit is one history entry and one patch that peers can apply', () => {
  resetState();
  const notes = [0, 1, 2, 3].map(i => ({ note: 60 + i, velocity: 100, startTick: i * 240, durationTicks: 240 }));
  addMidiPart({ id: 'p', trackId: 'track-1', startTick: 0, durationTicks: 1920, notes }, true);
  const peer = structuredClone(notes);
  const events: MidiNoteChangeEvent[] = [];
  const stop = subscribeToMidiNoteChanges(event => events.push(structuredClone(event)));
  const mirror = () => {
    const event = events.splice(0);
    assert.deepEqual(event.map(e => e.type), ['patch']);
    const patch = event[0] as Extract<MidiNoteChangeEvent, { type: 'patch' }>;
    const next = applyNotePatch(peer, patch.splices);
    assert.ok(next);
    peer.splice(0, peer.length, ...next);
    assert.deepEqual(peer, findMidiPart('p')!.notes);
    return patch;
  };
  try {
    // 0, 1, 3번은 옮기고 2번은 값이 같아 기록에서 빠진다.
    updateMultipleNotesInMidiPart('p', [3, 0, 1, 2].map(noteIndex => ({ noteIndex,
      changes: { startTick: notes[noteIndex].startTick + (noteIndex === 2 ? 0 : 120) } })));
    assert.equal(mirror().splices.length, 2);
    const moved = structuredClone(findMidiPart('p')!.notes);
    assert.deepEqual(moved.map(n => n.startTick), [120, 360, 480, 840]);
    undoMidiPart('p');
    mirror();
    assert.deepEqual(findMidiPart('p')!.notes, notes);
    redoMidiPart('p');
    mirror();
    assert.deepEqual(findMidiPart('p')!.notes, moved);
    updateMultipleNotesInMidiPart('p', [{ noteIndex: 0, changes: { startTick: 120 } }]);
    assert.equal(events.length, 0);
  } finally { stop(); }
});

test('a group offset is limited by the first note to reach an edge', () => {
  const note = (pitch: number, startTick: number) => ({ note: pitch, velocity: 100, startTick, durationTicks: 240 });
  const group = [note(1, 240), note(126, 1200)];
  assert.deepEqual(clampNoteGroupOffset(group, -480, -5, 1920), { deltaTick: -240, deltaPitch: -1 });
  assert.deepEqual(clampNoteGroupOffset(group, 960, 5, 1920), { deltaTick: 480, deltaPitch: 1 });
  // 이미 끝을 넘은 노트는 그 방향 이동만 막는다.
  assert.deepEqual(clampNoteGroupOffset(group, 240, 0, 1200), { deltaTick: 0, deltaPitch: 0 });
  assert.deepEqual(clampNoteGroupOffset(group, -240, 0, 1200), { deltaTick: -240, deltaPitch: 0 });
});

function signatureProject(noteCount: number) {
  resetState();
  // 반 마디짜리 인접 파트 두 개와 음·페달을 둔다.
  addMidiPart({ id: 'a', trackId: 'track-1', startTick: 1920, durationTicks: 960, notes: [],
    controlChanges: [{ tick: 101, controller: 64, value: 90 }] });
  addMidiPart({ id: 'b', trackId: 'track-1', startTick: 2880, durationTicks: 960, notes: [] });
  for (let i = 0; i < noteCount; i++) {
    addNoteToMidiPart('a', { note: 60 + i, velocity: 100, startTick: 100 + i, durationTicks: 101 });
  }
}
const signatureState = () => structuredClone({
  signature: getProject().timing!.timeSigMap,
  parts: getProject().midiParts,
});

test('time signature undo and redo restore parts, notes and pedal exactly', () => {
  signatureProject(4);
  const before = signatureState();
  updateTimeSignature([3, 4]);
  const after = signatureState();
  assert.deepEqual(after.parts.map(p => [p.startTick, p.durationTicks]), [[1440, 720], [2160, 720]]);
  assert.equal(after.parts[0].controlChanges![0].tick, 76);
  assert.equal(after.parts[0].notes[0].startTick, 75);
  undoMidiPartLevel();
  assert.deepEqual(signatureState(), before);
  redoMidiPartLevel();
  assert.deepEqual(signatureState(), after);
});

test('time signature change keeps note history usable before and after undo', () => {
  signatureProject(2);
  const before = signatureState();
  updateTimeSignature([3, 4]);
  undoMidiPart('a');
  assert.equal(findMidiPart('a')!.notes.length, 1);
  redoMidiPart('a');
  assert.equal(findMidiPart('a')!.notes.length, 2);
  removeNoteFromMidiPart('a', 0);
  undoMidiPartLevel();
  assert.deepEqual(findMidiPart('a')!.notes, before.parts[0].notes.slice(1));
  undoMidiPart('a');
  assert.deepEqual(findMidiPart('a')!.notes, before.parts[0].notes);
});

test('time signature change sends one update per part that a peer can apply', () => {
  signatureProject(50);
  const events: MidiPartChangeEvent[] = [];
  let noteEvents = 0;
  const stopParts = subscribeToMidiPartChanges(event => events.push(structuredClone(event)));
  const stopNotes = subscribeToMidiNoteChanges(() => { noteEvents++; });
  try {
    for (const step of [() => updateTimeSignature([3, 4]), undoMidiPartLevel, redoMidiPartLevel]) {
      const peer = structuredClone(getProject().midiParts);
      events.length = 0;
      step();
      for (const event of events) {
        assert.equal(event.type, 'update');
        if (event.type === 'update') Object.assign(peer.find(p => p.id === event.partId)!, event.changes);
      }
      assert.equal(events.length, 2);
      assert.equal(noteEvents, 0);
      assert.deepEqual(peer, getProject().midiParts);
    }
  } finally { stopParts(); stopNotes(); }
});

test('a split that rounds onto a part edge is rejected', () => {
  resetState();
  addMidiPart({ id: 'p', trackId: 'track-1', startTick: 0, durationTicks: 1920, notes: [] });
  // 0.0001마디는 0틱, 0.9999마디는 파트 끝으로 반올림된다.
  assert.equal(splitMidiPart('p', 0.0001), null);
  assert.equal(splitMidiPart('p', 0.9999), null);
  assert.equal(getProject().midiParts.length, 1);
});

test('splitting carries the held pedal value of every channel', () => {
  resetState();
  addMidiPart({ id: 'p', trackId: 'track-1', startTick: 0, durationTicks: 1920, notes: [], controlChanges: [
    { tick: 0, controller: 64, value: 80, channel: 0 },
    { tick: 10, controller: 64, value: 100, channel: 1 },
    { tick: 20, controller: 64, value: 70, channel: 2 },
    { tick: 30, controller: 64, value: 0, channel: 2 },
  ] });
  const { firstPartId, secondPartId } = splitMidiPart('p', 0.5)!;
  assert.deepEqual(findMidiPart(secondPartId)!.controlChanges!.map(cc => [cc.tick, cc.channel, cc.value]),
    [[0, 0, 80], [0, 1, 100]]);
  assert.deepEqual(findMidiPart(firstPartId)!.controlChanges!.filter(cc => cc.tick === 960)
    .map(cc => [cc.channel, cc.value]), [[0, 0], [1, 0]]);
});

// ---------------------------------------------------------------------------
// トラック・テンポ・ミキサーの取り消し (E-06)
// ---------------------------------------------------------------------------

const trackIds = () => getProject().tracks.map(track => track.id);
const trackNamed = (name: string) => getProject().tracks.find(track => track.name === name)!;
const undoDepth = () => getPartLevelHistory().undoStack.length;
/** 누르기 → 변경 → 떼기인 조작 하나. */
function gestureOf(run: () => void) { setEditPointer(true); run(); setEditPointer(false); }

function threeTracks() {
  resetState();
  const project = makeBaseProject();
  const base = project.tracks[0];
  project.tracks = [
    { ...base, id: 'a', name: 'A', effects: [] },
    { ...base, id: 'b', name: 'B', volume: 0.5, pan: -0.25, instrument: 'drum',
      effects: [{ type: 'reverb', enabled: true, params: { roomSize: 40 } }] },
    { ...base, id: 'c', name: 'C', effects: [] },
  ];
  setProject(project, true);
  addMidiPart({ id: 'p', trackId: 'b', startTick: 480, durationTicks: 960,
    notes: [{ note: 60, velocity: 90, startTick: 0, durationTicks: 480 }],
    controlChanges: [{ tick: 0, controller: 64, value: 127, channel: 0 }] }, true);
}

test('a deleted track returns at its place with parts, controllers, effects and settings', () => {
  threeTracks();
  const before = structuredClone({ track: trackNamed('B'), part: findMidiPart('p')! });
  removeTrackByUser('b');
  assert.deepEqual(trackIds(), ['a', 'c']);
  assert.equal(findMidiPart('p'), undefined);
  undoMidiPartLevel();
  const restored = trackNamed('B');
  assert.notEqual(restored.id, 'b', 'a removed ID stays tombstoned for peers');
  assert.deepEqual(getProject().tracks.map(track => track.name), ['A', 'B', 'C']);
  assert.deepEqual({ ...restored, id: 'b', previousMute: undefined }, { ...before.track, previousMute: undefined });
  assert.deepEqual(findMidiPart('p'), { ...before.part, trackId: restored.id });
});

test('older history follows a restored track and the deletion redoes repeatedly', () => {
  threeTracks();
  editTrack('b', { volume: 0.7 });
  updateMidiPart('p', { startTick: 960 });
  editTrack('b', { name: 'Bass' });
  addNoteToMidiPart('p', { note: 62, velocity: 80, startTick: 480, durationTicks: 240 });
  removeTrackByUser('b');
  for (let round = 0; round < 3; round++) {
    undoMidiPartLevel();
    assert.equal(trackNamed('Bass').volume, 0.7);
    assert.equal(findMidiPart('p')!.notes.length, 2);
    redoMidiPartLevel();
    assert.deepEqual(trackIds(), ['a', 'c']);
    assert.equal(findMidiPart('p'), undefined);
  }
  undoMidiPartLevel(); // delete
  undoMidiPartLevel(); // name
  assert.equal(trackNamed('B').volume, 0.7);
  undoMidiPartLevel(); // part move
  assert.equal(findMidiPart('p')!.startTick, 480);
  undoMidiPartLevel(); // volume
  assert.equal(trackNamed('B').volume, 0.5);
  redoMidiPartLevel();
  redoMidiPartLevel();
  redoMidiPartLevel();
  assert.equal(findMidiPart('p')!.startTick, 960);
  assert.equal(trackNamed('Bass').volume, 0.7);
  undoMidiPart('p');
  assert.equal(findMidiPart('p')!.notes.length, 1, 'the note history of the part survives');
});

test('adding a track is undone and redone, but not when it holds parts made elsewhere', () => {
  threeTracks();
  addTracksByUser([{ ...trackNamed('A'), id: 'new', name: 'New' }]);
  undoMidiPartLevel();
  assert.deepEqual(trackIds(), ['a', 'b', 'c']);
  redoMidiPartLevel();
  const added = trackNamed('New').id;
  addMidiPart({ id: 'peer', trackId: added, startTick: 0, durationTicks: 960, notes: [] }, true);
  undoMidiPartLevel();
  assert.ok(findMidiPart('peer'));
});

test('tracks and parts added together are one step', () => {
  threeTracks();
  const depth = undoDepth();
  addTracksByUser([{ ...trackNamed('A'), id: 'imported', name: 'Imported' }], [
    { id: 'i1', trackId: 'imported', startTick: 0, durationTicks: 960, notes: [] },
    { id: 'i2', trackId: 'a', startTick: 0, durationTicks: 960, notes: [] },
  ]);
  assert.equal(undoDepth(), depth + 1);
  undoMidiPartLevel();
  assert.deepEqual([trackIds(), findMidiPart('i1'), findMidiPart('i2')], [['a', 'b', 'c'], undefined, undefined]);
  redoMidiPartLevel();
  assert.equal(findMidiPart('i1')!.trackId, trackNamed('Imported').id);
  assert.equal(findMidiPart('i2')!.trackId, 'a');
});

test('tempo, track and master properties and effects undo in the order of the edits', () => {
  threeTracks();
  const snapshot = () => structuredClone({ tracks: getProject().tracks, bpm: getProject().timing!.tempoMap[0].mpqn,
    master: [getProject().masterVolume, getProject().masterPan, getProject().masterEffects], part: findMidiPart('p') });
  const states = [snapshot()];
  const step = (run: () => void) => { gestureOf(run); states.push(snapshot()); };
  step(() => editBpm(90));
  step(() => updateMidiPart('p', { startTick: 1920 }));
  step(() => editTrack('a', { volume: 0.25 }));
  step(() => editTrack('a', { pan: 0.5 }));
  step(() => editTrack('a', { name: 'Lead' }));
  step(() => editTrack('a', { instrument: 'drum' }));
  step(() => editMasterVolume(0.5));
  step(() => editMasterPan(-0.5));
  step(() => editEffects(null, () => addEffectToMaster({ type: 'eq', enabled: true, params: { lowGain: 0 } })));
  step(() => editEffects('a', () => addEffectToTrack('a', { type: 'eq', enabled: true, params: { lowGain: 0 } })));
  step(() => editEffects('a', () => addEffectToTrack('a', { type: 'reverb', enabled: true, params: {} })));
  step(() => editEffects('a', () => reorderEffectsInTrack('a', 0, 1)));
  step(() => editEffects('a', () => updateEffectInTrack('a', 0, { enabled: false })));
  step(() => editEffects('a', () => removeEffectFromTrack('a', 1)));
  step(() => editTimeSignature([3, 4]));
  for (let i = states.length - 2; i >= 0; i--) {
    undoMidiPartLevel();
    assert.deepEqual(snapshot(), states[i], `undo to state ${i}`);
  }
  for (let i = 1; i < states.length; i++) {
    redoMidiPartLevel();
    assert.deepEqual(snapshot(), states[i], `redo to state ${i}`);
  }
});

test('one drag, one run of wheel steps and one knob turn are one step each', () => {
  threeTracks();
  const depth = undoDepth();
  gestureOf(() => { for (const volume of [0.1, 0.2, 0.3]) editTrack('a', { volume }); });
  gestureOf(() => editTrack('a', { volume: 0.4 }));
  assert.equal(undoDepth(), depth + 2);
  // 휠: 누르지 않고 이어지는 변경
  for (const pan of [0.01, 0.02, 0.03]) editTrack('a', { pan });
  assert.equal(undoDepth(), depth + 3);
  for (const roomSize of [10, 20, 30]) {
    editEffects('b', () => updateEffectInTrack('b', 0, { params: { roomSize } }));
  }
  assert.equal(undoDepth(), depth + 4);
  undoMidiPartLevel();
  assert.equal(trackNamed('B').effects[0].params.roomSize, 40);
  undoMidiPartLevel();
  assert.equal(trackNamed('A').pan, 0);
  undoMidiPartLevel();
  assert.equal(trackNamed('A').volume, 0.3);
  // 되돌아온 끌기는 남지 않는다.
  gestureOf(() => { editTrack('a', { volume: 0.9 }); editTrack('a', { volume: 0.3 }); });
  assert.equal(undoDepth(), depth + 1);
});

test('a run of meter changes is one step and an empty project records it too', () => {
  for (const withPart of [true, false]) {
    threeTracks();
    if (!withPart) removeMidiPart('p', true);
    const depth = undoDepth();
    editTimeSignature([3, 4]);
    editTimeSignature([5, 4]);
    editTimeSignature([7, 8]);
    assert.equal(undoDepth(), depth + 1);
    undoMidiPartLevel();
    assert.deepEqual(getProject().timing!.timeSigMap[0], { tick: 0, num: 4, den: 4 });
    if (withPart) assert.equal(findMidiPart('p')!.startTick, 480);
  }
});

test('changes made without the user edit functions stay out of the history', () => {
  threeTracks();
  updateTrack('a', { volume: 0.1, name: 'Remote' });
  updateTrack('a', { mute: true, solo: true });
  updateBpm(70);
  addEffectToMaster({ type: 'eq', enabled: true, params: {} });
  updateMasterVolume(0.2);
  addTrack({ ...trackNamed('C'), id: 'loaded' });
  assert.equal(undoDepth(), 0);
});

test('a value changed elsewhere is not overwritten and loading clears everything', () => {
  threeTracks();
  editTrack('a', { volume: 0.5 });
  editBpm(90);
  updateBpm(140);
  undoMidiPartLevel();
  assert.equal(getProject().timing!.tempoMap[0].mpqn, 60000000 / 140);
  assert.equal(trackNamed('A').volume, 1, 'the stale entry is skipped');
  editTrack('a', { volume: 0.5 });
  setProject(makeBaseProject(), true);
  assert.equal(undoDepth(), 0);
});

console.log('\n' + '='.repeat(60));
console.log(`\nResult: ${passCount}/${testCount} passed`);
if (failCount > 0) process.exit(1);

