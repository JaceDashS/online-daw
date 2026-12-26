#!/usr/bin/env tsx
/**
 * Store module verification tests.
 *
 * Covered modules:
 * - projectState: get/set, snapshots, immutable updates, indexes
 * - projectEvents: project and track subscriptions
 * - projectActions: BPM, time signature, master controls
 * - trackActions: track add/find
 * - projectMigration: legacy project migration
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  createProjectSnapshot,
  getProject,
  getDocumentGeneration,
  findMidiPartById,
  findMidiPartsByTrackId,
  restoreProjectFromSnapshot,
  setProject,
  updateProjectImmutable,
} from '../../src/store/projectState';
import {
  notifyProjectChange,
  notifyTrackChange,
  subscribeToProjectChanges,
  subscribeToTrackChanges,
} from '../../src/store/projectEvents';
import {
  updateBpm,
  updateMasterPan,
  updateMasterVolume,
  updateTimeSignature,
} from '../../src/store/projectActions';
import { addTrack, findTrack, removeTrack } from '../../src/store/actions/trackActions';
import { migrateProjectAtLoad } from '../../src/store/projectMigration';
import { addNoteToMidiPart, updateNoteInMidiPart } from '../../src/store/actions/noteActions';
import { addMidiPart, cloneMultipleMidiParts, updateMultipleMidiParts } from '../../src/store/midiPartActions';
import { calculatePartDropPosition } from '../../src/components/EventDisplay/EventDisplayCalculations';
import { ticksToMeasurePure } from '../../src/utils/midiTickUtils';
import { undoMidiPart, redoMidiPart, undoMidiPartLevel, redoMidiPartLevel } from '../../src/store/projectStore';
import { createPartTimeMapper } from '../../src/domain/timing/partTimeMapper';
import { buildPlaybackEvents } from '../../src/core/audio/buildPlaybackEvents';
import type { Project, Track } from '../../src/types/project';
import { getMidiPartHistory } from '../../src/store/history/noteHistory';
import { getPartLevelHistory, getHistoryGeneration } from '../../src/store/history/partHistory';

import {
  audibleNoteIndices, clearClipboardForTests, copyNotes, copyParts, cutNotes, cutParts, duplicateNotes,
  duplicateParts, pasteNotes, pasteParts,
} from '../../src/store/actions/clipboardActions';

type TestFn = () => void;

let testCount = 0;
let passCount = 0;
let failCount = 0;

function createTrack(id: string, name = 'Test Track'): Track {
  return {
    id,
    name,
    instrument: 'piano',
    volume: 1.0,
    pan: 0.0,
    effects: [],
    solo: false,
    mute: false,
    mutedBySolo: false,
  };
}

function createTestProject(): Project {
  return {
    version: 2,
    timing: {
      ppqn: 480,
      tempoMap: [{ tick: 0, mpqn: 500000 }],
      timeSigMap: [{ tick: 0, num: 4, den: 4 }],
    },
    tracks: [createTrack('track-1', 'Track 1')],
    midiParts: [],
    masterVolume: 1.0,
    masterPan: 0.0,
    masterEffects: [],
  };
}

function resetProject(): void {
  setProject(createTestProject(), true);
}

function test(name: string, fn: TestFn): void {
  testCount += 1;
  try {
    fn();
    passCount += 1;
    console.log(`PASS ${name}`);
  } catch (err) {
    failCount += 1;
    console.error(`FAIL ${name}`);
    console.error(`  ${(err as Error).message}`);
    const stackLine = (err as Error).stack?.split('\n')[1];
    if (stackLine) {
      console.error(`  ${stackLine}`);
    }
  }
}

console.log('Store module verification tests\n');
console.log('='.repeat(60));

test('trackActions: deleting the last solo clears automatic mutes and restores playback', () => {
  const project = createTestProject();
  project.tracks = [
    { ...createTrack('solo'), solo: true },
    { ...createTrack('audible'), mutedBySolo: true },
    { ...createTrack('manual'), mute: true, mutedBySolo: true },
  ];
  project.midiParts = project.tracks.map(track => ({ id: `part-${track.id}`, trackId: track.id,
    startTick: 0, durationTicks: 480, notes: [{ note: 60, velocity: 100, startTick: 0, durationTicks: 480 }] }));
  setProject(project, true);
  const changes: Array<{ trackId: string; changes: Partial<Track> }> = [];
  const unsubscribe = subscribeToTrackChanges(event => {
    if (event.type === 'update') changes.push({ trackId: event.trackId, changes: event.changes });
  });
  try {
    removeTrack('solo');
    assert.deepEqual(project.tracks.map(track => [track.id, track.mute, track.mutedBySolo]),
      [['audible', false, false], ['manual', true, false]]);
    assert.deepEqual(buildPlaybackEvents(project).map(event => event.track.id), ['audible']);
    assert.deepEqual(changes.map(event => event.trackId), ['audible', 'manual']);
    assert.equal(project.midiParts.some(part => part.trackId === 'solo'), false);
  } finally { unsubscribe(); }
});

test('trackActions: deleting one of multiple solos preserves automatic and manual mutes', () => {
  const project = createTestProject();
  project.tracks = [{ ...createTrack('solo'), solo: true }, { ...createTrack('remaining'), solo: true },
    { ...createTrack('manual'), mute: true, mutedBySolo: true }];
  setProject(project, true);
  removeTrack('solo');
  assert.equal(findTrack('remaining')?.solo, true);
  assert.equal(findTrack('manual')?.mutedBySolo, true);
  assert.equal(findTrack('manual')?.mute, true);
});

test('projectState: getProject returns a valid project', () => {
  resetProject();

  const project = getProject();
  assert.equal(project.version, 2);
  assert.ok(project.timing);
  assert.equal(project.tracks.length, 1);
  assert.equal(project.tracks[0].id, 'track-1');
});

test('projectState: setProject updates current project and rebuilds indexes', () => {
  const project = createTestProject();
  project.tracks = [createTrack('indexed-track', 'Indexed Track')];

  setProject(project, true);

  assert.equal(getProject().tracks[0].id, 'indexed-track');
  assert.equal(findTrack('indexed-track')?.name, 'Indexed Track');
});

test('projectState: malformed loads preserve document, indexes, histories and notifications', () => {
  const original = createTestProject();
  const note = { note: 60, velocity: 100, startTick: 0, durationTicks: 480 };
  const part = { id: 'retained-part', trackId: 'track-1', startTick: 0, durationTicks: 480, notes: [] };
  setProject(original);
  addMidiPart(part);
  addNoteToMidiPart(part.id, note);
  addNoteToMidiPart(part.id, { ...note, note: 62 });
  undoMidiPart(part.id);
  const retainedPart = findMidiPartById(part.id)!;
  const noteHistory = getMidiPartHistory(part.id);
  const savedNoteHistory = structuredClone(noteHistory);
  const partHistory = structuredClone(getPartLevelHistory());
  const generation = getDocumentGeneration();
  const historyGeneration = getHistoryGeneration();
  let notifications = 0;
  const unsubscribers = [
    subscribeToProjectChanges(() => notifications++),
    subscribeToTrackChanges(() => notifications++),
  ];
  const timing = createTestProject().timing!;
  const malformed: Record<string, unknown>[] = [
    { timing: {} },
    ...[null, false, 0, ''].map(timing => ({ timing })),
    ...[0, -1, 1.5, NaN, Infinity].map(ppqn => ({ timing: { ...timing, ppqn } })),
    { timing: { ...timing, tempoMap: {} } },
    { timing: { ...timing, timeSigMap: null } },
    ...[NaN, Infinity, -1].map(tick => ({ timing: { ...timing, tempoMap: [{ tick, mpqn: 500000 }] } })),
    ...[0, NaN, Infinity].map(mpqn => ({ timing: { ...timing, tempoMap: [{ tick: 0, mpqn }] } })),
    ...[NaN, -1].map(tick => ({ timing: { ...timing, timeSigMap: [{ tick, num: 4, den: 4 }] } })),
    { timing: { ...timing, timeSigMap: [{ tick: 0, num: 0, den: 4 }] } },
    { timing: { ...timing, timeSigMap: [{ tick: 0, num: 4, den: Infinity }] } },
    { tracks: null }, { tracks: {} }, { tracks: [null] }, { tracks: [{ id: 5 }] },
    { midiParts: null }, { midiParts: {} }, { midiParts: [null] }, { midiParts: [{}] },
  ];
  const candidatePart = { ...part, notes: [note], controlChanges: [{ tick: 0, controller: 64, value: 127 }] };
  malformed.push(
    ...[0, 3, null, '2', NaN].map(version => ({ version })),
    { tracks: [createTrack('duplicate'), createTrack('duplicate')] },
    { midiParts: [candidatePart, candidatePart] },
    ...[{ trackId: 'missing' }, { trackId: 1 }, { startTick: Infinity }, { durationTicks: -1 },
      { notes: null }, { notes: {} }, { notes: [null] }, { notes: [{}] },
      { controlChanges: null }, { controlChanges: {} }, { controlChanges: [null] },
      { controlChanges: [{}] }].map(fields => ({ midiParts: [{ ...candidatePart, ...fields }] })),
    ...[{ note: 128 }, { note: 1.5 }, { velocity: -1 }, { velocity: NaN },
      { channel: 16 }, { channel: null }, { releaseVelocity: 128 },
      { startTick: Infinity }, { durationTicks: NaN }, { durationTicks: -1 }]
      .map(fields => ({ midiParts: [{ ...candidatePart, notes: [{ ...note, ...fields }] }] })),
    ...[{ tick: NaN }, { controller: 128 }, { value: -1 }, { channel: 16 }]
      .map(fields => ({ midiParts: [{ ...candidatePart,
        controlChanges: [{ ...candidatePart.controlChanges[0], ...fields }] }] })),
    ...[null, {}, [null], [{ type: 'delay', enabled: true, params: null }]]
      .map(effects => ({ tracks: [{ ...createTrack('track-1'), effects }] })),
    { masterEffects: [null] },
    ...[{ name: undefined }, { name: null }, { instrument: undefined }, { instrument: 1 },
      { volume: undefined }, { volume: NaN }, { volume: Infinity }, { pan: undefined }, { pan: NaN },
      { solo: undefined }, { solo: 1 }, { mute: null }, { mute: 'false' },
      { mutedBySolo: undefined }, { previousMute: 0 }]
      .map(fields => ({ tracks: [{ ...createTrack('track-1'), ...fields }] })),
  );
  try {
    for (const fields of malformed) {
      assert.throws(() => setProject({ ...createTestProject(), ...fields } as Project));
      assert.equal(getProject(), original);
      assert.equal(getDocumentGeneration(), generation);
      assert.equal(getHistoryGeneration(), historyGeneration);
      assert.equal(findTrack('track-1'), original.tracks[0]);
      assert.equal(findMidiPartById(part.id), retainedPart);
      assert.deepEqual(findMidiPartsByTrackId('track-1'), [retainedPart]);
      assert.equal(getMidiPartHistory(part.id), noteHistory);
      assert.deepEqual(noteHistory, savedNoteHistory);
      assert.deepEqual(getPartLevelHistory(), partHistory);
      assert.equal(notifications, 0);
    }
  } finally {
    unsubscribers.forEach(unsubscribe => unsubscribe());
  }
  undoMidiPart(part.id);
  assert.deepEqual(findMidiPartById(part.id)!.notes, []);
  redoMidiPart(part.id);
  assert.deepEqual(findMidiPartById(part.id)!.notes, [note]);
  undoMidiPartLevel();
  assert.equal(findMidiPartById(part.id), undefined);
  redoMidiPartLevel();
  assert.deepEqual(findMidiPartById(part.id)!.notes, [note]);
});

test('projectState: valid empty timing maps and legacy timing defaults still load', () => {
  const project = createTestProject();
  project.timing = { ppqn: 960, tempoMap: [], timeSigMap: [] };
  const generation = getDocumentGeneration();
  setProject(project);
  assert.equal(getDocumentGeneration(), generation + 1);
  assert.equal(getProject(), project);
  const legacy = { version: 1, bpm: 90, timeSignature: [3, 4], tracks: [], midiParts: [] } as unknown as Project;
  setProject(legacy);
  assert.equal(getDocumentGeneration(), generation + 2);
  assert.equal(getProject().version, 2);
  assert.equal(getProject().timing!.tempoMap[0].mpqn, Math.round(60000000 / 90));
  assert.deepEqual(getProject().timing!.timeSigMap[0], { tick: 0, num: 3, den: 4 });
  setProject({ version: 2 } as Project, true);
  assert.equal(getDocumentGeneration(), generation + 3);
  assert.deepEqual(getProject().tracks, []);
  assert.deepEqual(getProject().midiParts, []);
  assert.equal(getProject().timing!.tempoMap[0].mpqn, 500000);
});

test('projectState: signed offsets, trimmed notes, optional channels and zero-length CC parts load', () => {
  const project = createTestProject();
  project.midiParts = [{ id: 'trimmed', trackId: 'track-1', startTick: 480, durationTicks: 120,
    notes: [{ note: 0, velocity: 0, startTick: -120.5, durationTicks: 960,
      channel: 0, releaseVelocity: 127 }, { note: 127, velocity: 127, startTick: 960, durationTicks: 0 }],
    controlChanges: [{ tick: -120.5, controller: 0, value: 0, channel: 15 }] },
  { id: 'cc-only', trackId: 'track-1', startTick: 0, durationTicks: 0, notes: [],
    controlChanges: [{ tick: 0, controller: 127, value: 127 }] }];
  const saved = JSON.parse(JSON.stringify(project));
  setProject(saved);
  assert.deepEqual(getProject(), project);
});

test('projectState: actual measure-based legacy parts and notes migrate before validation', () => {
  for (const version of [undefined, 1]) {
    const legacy = { version, bpm: 120, timeSignature: [4, 4], tracks: [createTrack('track-1')],
      midiParts: [{ id: 'legacy', trackId: 'track-1', measureStart: 1, measureDuration: 2,
        notes: [{ note: 60, velocity: 100, measureStart: 0.5, measureDuration: 0.25 }],
        controlChanges: [{ tick: -120, controller: 64, value: 127 }] }] };
    setProject(legacy as unknown as Project);
    const part = getProject().midiParts[0];
    assert.equal(part.startTick, 1920);
    assert.equal(part.durationTicks, 3840);
    assert.equal(part.notes[0].startTick, 960);
    assert.equal(part.notes[0].durationTicks, 480);
    assert.equal(part.controlChanges![0].tick, -120);
    assert.equal(getProject().version, 2);
    for (const controlChanges of [null, {}, [null]]) {
      assert.throws(() => setProject({ ...legacy,
        midiParts: [{ ...legacy.midiParts[0], controlChanges }] } as unknown as Project));
    }
  }
});

test('projectState: generated QA fixture and finite track gains above unity still load', () => {
  const fixture = JSON.parse(readFileSync(new URL('../../case-tests/fixtures/qa-project.json', import.meta.url), 'utf8')) as Project;
  setProject(fixture);
  assert.deepEqual(getProject(), fixture);
  const project = createTestProject();
  project.tracks[0].volume = 1.2;
  project.tracks[0].previousMute = false;
  setProject(project);
  assert.equal(getProject().tracks[0].volume, 1.2);
});

test('projectState: legacy conversion preserves an existing nondefault PPQN', () => {
  const project = createTestProject();
  project.version = 1;
  project.timing!.ppqn = 960;
  project.midiParts = [{ id: 'legacy-960', trackId: 'track-1', measureStart: 1, measureDuration: 2,
    notes: [{ note: 60, velocity: 100, measureStart: 0.5, measureDuration: 0.25 }] }] as unknown as Project['midiParts'];
  setProject(project);
  const part = getProject().midiParts[0];
  assert.equal(getProject().timing!.ppqn, 960);
  assert.deepEqual([part.startTick, part.durationTicks, part.notes[0].startTick, part.notes[0].durationTicks],
    [3840, 7680, 1920, 960]);
});

test('a note moved and resized after a tempo change keeps its playback timing on reload', () => {
  const project = createTestProject();
  const timing = project.timing!;
  timing.tempoMap.push({ tick: 960, mpqn: 1000000 });
  const part = {
    id: 'slow-clip', trackId: project.tracks[0].id, startTick: 1920, durationTicks: 2400,
    notes: [{ note: 60, velocity: 100, startTick: 480, durationTicks: 480 }],
  };
  project.midiParts.push(part);
  setProject(project);

  const editor = createPartTimeMapper(timing.tempoMap, [4, 4], timing.ppqn, part.startTick);
  const note = part.notes[0];
  assert.equal(editor.tickToLocal(note.startTick), 1);
  assert.equal(editor.tickToLocal(part.durationTicks), 5);
  const movedStart = editor.localToTick(editor.snapLocal(2));
  updateNoteInMidiPart(part.id, 0, { startTick: movedStart });
  const resizedEnd = editor.localToTick(editor.snapLocal(4));
  updateNoteInMidiPart(part.id, 0, { durationTicks: resizedEnd - movedStart });

  setProject(JSON.parse(JSON.stringify(getProject())));
  const loaded = getProject();
  const clip = loaded.midiParts[0];
  const saved = clip.notes[0];
  assert.deepEqual([saved.startTick, saved.durationTicks], [960, 960]);
  const reopened = createPartTimeMapper(loaded.timing!.tempoMap, [4, 4], loaded.timing!.ppqn, clip.startTick);
  const local = reopened.rangeToLocal(saved.startTick, saved.durationTicks);
  assert.deepEqual(local, { startTime: 2, duration: 2 });
  const [event] = buildPlaybackEvents(loaded);
  assert.equal(event.startTime, reopened.partStartSeconds + local.startTime);
  assert.equal(event.duration, local.duration);
});

for (const operation of ['move', 'clone'] as const) {
  test(`group ${operation} clamped at tick zero preserves spacing through history and JSON reload`, () => {
    const project = createTestProject();
    project.midiParts = [120, 960].map((startTick, index) => ({
      id: `group-${index}`, trackId: 'track-1', startTick, durationTicks: 480,
      notes: [{ note: 60 + index, velocity: 100, startTick: 0, durationTicks: 240 }],
    }));
    setProject(project);
    const { partDropPositions } = calculatePartDropPosition({
      partDragStart: { x: 0, y: 20, partStartTick: 960, partTrackId: 'track-1', clickOffsetX: 0 },
      partDragOffset: { x: -50, y: 0 },
      draggedPartsInfo: project.midiParts.map(part => ({
        partId: part.id, originalStartTick: part.startTick, originalTrackId: part.trackId,
      })),
      pixelsPerSecond: 100, tracks: project.tracks, trackHeights: new Map([['track-1', 70]]),
      isTrackMovingMode: false, isQuantizeEnabled: true, bpm: 120, ppqn: 480, timeSignature: [4, 4],
    });
    let affectedIds: string[];
    if (operation === 'move') {
      updateMultipleMidiParts(partDropPositions.map(part => ({
        partId: part.partId, updates: { startTick: part.newStartTick, trackId: part.newTrackId },
      })));
      affectedIds = project.midiParts.map(part => part.id);
    } else {
      affectedIds = cloneMultipleMidiParts(partDropPositions.map(part => ({
        partId: part.partId, newTrackId: part.newTrackId,
        newMeasureStart: ticksToMeasurePure(part.newStartTick, 0, [4, 4], 480).measureStart,
      })));
    }
    const affectedStarts = () => affectedIds.map(id => findMidiPartById(id)?.startTick);
    assert.deepEqual(affectedStarts(), [0, 840]);
    undoMidiPartLevel();
    assert.deepEqual(getProject().midiParts.map(part => part.startTick), [120, 960]);
    redoMidiPartLevel();
    assert.deepEqual(affectedStarts(), [0, 840]);
    const saved = JSON.parse(JSON.stringify(getProject()));
    setProject(saved);
    assert.deepEqual(getProject(), saved);
    assert.deepEqual(affectedStarts(), [0, 840]);
  });
}

test('projectState: createProjectSnapshot creates a deep clone', () => {
  resetProject();

  const project = getProject();
  const snapshot = createProjectSnapshot();

  assert.notEqual(snapshot, project);
  assert.equal(snapshot.version, project.version);

  snapshot.tracks.push(createTrack('snapshot-track', 'Snapshot Track'));

  assert.notEqual(getProject().tracks.length, snapshot.tracks.length);
});

test('projectState: restoreProjectFromSnapshot restores state and indexes', () => {
  resetProject();

  const snapshot = createProjectSnapshot();
  addTrack(createTrack('temporary-track', 'Temporary Track'));

  assert.ok(findTrack('temporary-track'));

  restoreProjectFromSnapshot(snapshot);

  assert.equal(getProject().tracks.length, snapshot.tracks.length);
  assert.equal(findTrack('temporary-track'), undefined);
  assert.ok(findTrack('track-1'));
});

test('projectState: updateProjectImmutable applies updates without mutating the snapshot input', () => {
  resetProject();

  updateProjectImmutable((project) => ({
    ...project,
    masterVolume: 0.9,
    tracks: [...project.tracks, createTrack('immutable-track', 'Immutable Track')],
  }));

  const updated = getProject();
  assert.equal(updated.masterVolume, 0.9);
  assert.ok(findTrack('immutable-track'));
});

test('projectEvents: subscribeToProjectChanges receives and unsubscribes events', () => {
  resetProject();
  let receivedBpm = 0;

  const unsubscribe = subscribeToProjectChanges((event) => {
    if (event.type === 'bpm') {
      receivedBpm = event.bpm;
    }
  });

  notifyProjectChange({ type: 'bpm', bpm: 140 });
  assert.equal(receivedBpm, 140);

  unsubscribe();
  notifyProjectChange({ type: 'bpm', bpm: 150 });
  assert.equal(receivedBpm, 140);
});

test('projectEvents: subscribeToTrackChanges receives and unsubscribes events', () => {
  resetProject();
  let receivedTrackId: string | null = null;

  const unsubscribe = subscribeToTrackChanges((event) => {
    receivedTrackId = event.trackId;
  });

  notifyTrackChange('track-1', { volume: 0.8 }, 'update');
  assert.equal(receivedTrackId, 'track-1');

  unsubscribe();
  notifyTrackChange('track-2', { volume: 0.6 }, 'update');
  assert.equal(receivedTrackId, 'track-1');
});

test('projectActions: updateBpm updates timing and emits a bpm event', () => {
  resetProject();
  let eventBpm = 0;

  const unsubscribe = subscribeToProjectChanges((event) => {
    if (event.type === 'bpm') {
      eventBpm = event.bpm;
    }
  });

  updateBpm(140);

  const tempo = getProject().timing?.tempoMap[0];
  assert.ok(tempo);
  assert.equal(60000000 / tempo.mpqn, 140);
  assert.equal(eventBpm, 140);

  unsubscribe();
});

test('projectActions: updateBpm sends one event however many clips exist', () => {
  resetProject();
  for (let i = 0; i < 200; i++) {
    addMidiPart({ id: `bpm-part-${i}`, trackId: getProject().tracks[0].id, startTick: i * 1920, durationTicks: 1920, notes: [] });
  }
  const events: string[] = [];
  const unsubscribe = subscribeToProjectChanges((event) => events.push(event.type));
  updateBpm(90);
  unsubscribe();
  assert.deepEqual(events, ['bpm']);
});

test('setProject announces a replacement with one event however many parts it has', () => {
  resetProject();
  const project = structuredClone(getProject());
  project.midiParts = Array.from({ length: 200 }, (_, i) => ({
    id: `loaded-${i}`, trackId: project.tracks[0].id, startTick: i * 1920, durationTicks: 1920, notes: [],
  }));
  const events: string[] = [];
  const unsubscribe = subscribeToProjectChanges((event) => events.push(event.type));
  setProject(project);
  unsubscribe();
  assert.deepEqual(events, ['bpm', 'timeSignature', 'replace']);
});

test('projectActions: updateTimeSignature updates timing', () => {
  resetProject();

  updateTimeSignature([3, 4]);

  const timeSignature = getProject().timing?.timeSigMap[0];
  assert.ok(timeSignature);
  assert.equal(timeSignature.num, 3);
  assert.equal(timeSignature.den, 4);
});

test('projectActions: master controls update project state', () => {
  resetProject();

  updateMasterVolume(0.75);
  updateMasterPan(-0.5);

  const project = getProject();
  assert.equal(project.masterVolume, 0.75);
  assert.equal(project.masterPan, -0.5);
});

test('trackActions: addTrack adds a track and updates the index', () => {
  resetProject();

  addTrack(createTrack('added-track', 'Added Track'));

  assert.equal(getProject().tracks.length, 2);
  assert.equal(findTrack('added-track')?.name, 'Added Track');
});

test('projectMigration: migrateProjectAtLoad migrates legacy project timing', () => {
  const legacyProject = {
    version: 1,
    bpm: 120,
    timeSignature: [4, 4],
    tracks: [],
    midiParts: [],
  } as unknown as Project;

  const migrated = migrateProjectAtLoad(legacyProject);

  assert.equal(migrated.version, 2);
  assert.ok(migrated.timing);
  assert.ok(migrated.timing.tempoMap.length > 0);
  assert.ok(migrated.timing.timeSigMap.length > 0);
});

// ---------------------------------------------------------------------------
// クリップボード (E-05)
// ---------------------------------------------------------------------------

function clipboardProject() {
  const project = createTestProject();
  project.tracks = [createTrack('a'), createTrack('b'), createTrack('c')];
  project.midiParts = [
    { id: 'p1', trackId: 'a', startTick: 960, durationTicks: 1920,
      notes: [{ note: 60, velocity: 90, startTick: 0, durationTicks: 480 }, { note: 64, velocity: 70, startTick: 480, durationTicks: 480 }],
      controlChanges: [{ tick: 120, controller: 64, value: 127 }] },
    { id: 'p2', trackId: 'b', startTick: 1920, durationTicks: 1920, notes: [] },
  ];
  setProject(project, true);
}
const partOf = (id: string) => findMidiPartById(id)!;
const content = (id: string) => {
  const { trackId, startTick, durationTicks, notes, controlChanges } = partOf(id);
  return { trackId, startTick, durationTicks, notes, controlChanges };
};

test('paste keeps tracks, distances and controllers, holds a copy and is one undo step', () => {
  clipboardProject();
  clearClipboardForTests();
  assert.deepEqual(pasteParts(0, null), []);
  assert.equal(copyParts(['p1', 'p2']), true);
  partOf('p1').notes[0].velocity = 1;
  const depth = getPartLevelHistory().undoStack.length;
  const [first, second] = pasteParts(7680, 'c');
  assert.deepEqual([content(first).startTick, content(second).startTick], [7680, 8640]);
  assert.deepEqual([content(first).trackId, content(second).trackId], ['a', 'b']);
  assert.equal(partOf(first).notes[0].velocity, 90, 'the clipboard holds a copy');
  assert.deepEqual(partOf(first).controlChanges, [{ tick: 120, controller: 64, value: 127 }]);
  assert.notEqual(partOf(first).notes, partOf(second).notes);
  assert.equal(getPartLevelHistory().undoStack.length, depth + 1);
  undoMidiPartLevel();
  assert.equal(getProject().midiParts.length, 2);
  redoMidiPartLevel();
  assert.equal(getProject().midiParts.length, 4);
});

test('parts whose track is gone go to the selected track, or the first one', () => {
  clipboardProject();
  copyParts(['p1', 'p2']);
  removeTrack('a');
  removeTrack('b');
  assert.deepEqual(pasteParts(0, 'c').map(id => partOf(id).trackId), ['c', 'c']);
  getProject().tracks.unshift(createTrack('d'));
  assert.equal(partOf(pasteParts(0, 'master')[0]).trackId, 'd');
});

test('duplicate places the group after its own end; cut is one step', () => {
  clipboardProject();
  const copies = duplicateParts(['p1', 'p2']);
  // 960..3840 묶음은 2880 뒤에 놓인다.
  assert.deepEqual(copies.map(id => partOf(id).startTick), [3840, 4800]);
  assert.equal(cutParts(copies), true);
  assert.equal(getProject().midiParts.length, 2);
  undoMidiPartLevel();
  assert.equal(getProject().midiParts.length, 4);
});

test('note paste stays inside the part and reports what does not fit', () => {
  clipboardProject();
  clearClipboardForTests();
  assert.equal(copyNotes('p1', [0, 1]), true);
  const inserted = pasteNotes('p1', 1800);
  assert.deepEqual(inserted.notes.map(note => note.startTick), [960, 1440]);
  assert.deepEqual([inserted.indices, inserted.skipped], [[2, 3], 0]);
  undoMidiPart('p1');
  assert.equal(partOf('p1').notes.length, 2);

  addMidiPart({ id: 'short', trackId: 'c', startTick: 0, durationTicks: 480, notes: [] }, true);
  const partial = pasteNotes('short', 240);
  assert.deepEqual([partial.notes.map(note => note.startTick), partial.skipped], [[0], 1]);
});

test('note duplicate follows the group, never loses notes silently and cut skips hidden notes', () => {
  clipboardProject();
  const doubled = duplicateNotes('p1', [0, 1]);
  assert.deepEqual(doubled.notes.map(note => note.startTick), [960, 1440]);
  const none = duplicateNotes('p1', doubled.indices);
  assert.deepEqual([none.indices, none.skipped], [[], 2]);
  partOf('p1').notes.push({ note: 50, velocity: 80, startTick: -960, durationTicks: 480 });
  const hidden = partOf('p1').notes.length - 1;
  assert.equal(audibleNoteIndices('p1').includes(hidden), false);
  cutNotes('p1', [0, hidden]);
  assert.equal(partOf('p1').notes.some(note => note.startTick === -960), true);
  assert.equal(partOf('p1').notes.length, hidden);
});

console.log('\n' + '='.repeat(60));
console.log(`\nResult: ${passCount}/${testCount} passed`);

if (failCount > 0) {
  console.error(`\n${failCount} test(s) failed`);
  process.exit(1);
}

console.log('\nAll store module verification tests passed.');
