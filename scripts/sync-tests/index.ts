#!/usr/bin/env tsx
/**
 * Sync module verification tests.
 *
 * Covered modules:
 * - SyncManager: initial project state serialization and deserialization
 */

import assert from 'node:assert/strict';
import { mock as clock } from 'node:test';

import { mergeNotes, splitMidiPart, splitNote, undoMidiPart, redoMidiPart } from '../../src/store/projectStore';
import { setAudioBufferSize } from '../../src/store/actions/settingsActions';
import { SyncManager } from '../../src/core/sync/SyncManager';
import { buildPlaybackEvents } from '../../src/core/audio/buildPlaybackEvents';
import { playbackController } from '../../src/core/audio/PlaybackController';
import { CollaborationManager } from '../../src/core/sync/CollaborationManager';
import { isCollaborationSessionActive, setCollaborationManager } from '../../src/core/sync/collaborationSession';
import { encodeTransfer, FrameReceiver } from '../../src/core/sync/messageFrames';
import { WebRTCManager } from '../../src/core/sync/WebRTCManager';
import type { ChangeMessage, P2PMessage, RemoteChange } from '../../src/core/sync/types/p2p';
import { getProject, setProject } from '../../src/store/projectState';
import { setSongRange, updateMasterVolume } from '../../src/store/projectActions';
import { addTodo, setTodoCompleted } from '../../src/store/actions/todoActions';
import { toastStore } from '../../src/utils/toastStore';
import { addTrack, removeTrack, updateTrack } from '../../src/store/actions/trackActions';
import { addMidiPart } from '../../src/store/midiPartActions';
import {
  notifyMidiNoteChange,
  notifyMidiPartChange,
  notifyProjectChange,
  notifyTrackChange,
  subscribeToProjectChanges,
  subscribeToTrackChanges,
} from '../../src/store/projectEvents';
import type { AudioClip, Project, Track } from '../../src/types/project';

import { addTracksByUser, editAudioClips, removeTrackByUser, editBpm, editTrack } from '../../src/store/actions/userEdits';
import { findAudioClip, getAudioClips } from '../../src/store/actions/audioClipActions';
import { removeSelection } from '../../src/store/actions/clipboardActions';
import { undoMidiPartLevel, redoMidiPartLevel } from '../../src/store/projectStore';
import { resetAllHistoriesForTests } from '../../src/store/history/history';

type TestFn = () => void;
type P2PCallback = (message: P2PMessage) => void;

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
    midiParts: [
      {
        id: 'part-1',
        trackId: 'track-1',
        startTick: 0,
        durationTicks: 960,
        notes: [{ note: 60, velocity: 100, startTick: 0, durationTicks: 480 }],
      },
    ],
    masterVolume: 1.0,
    masterPan: 0.0,
    masterEffects: [],
  };
}

function createMockCollaborationManager(opts: { clientId: string; isHost: boolean }) {
  const p2pCallbacks: P2PCallback[] = [];
  const sentToGuest: Array<{ guestId: string; message: P2PMessage }> = [];
  const sentToHost: P2PMessage[] = [];
  const broadcasts: P2PMessage[] = [];

  const manager = {
    getClientId: () => opts.clientId,
    getIsHost: () => opts.isHost,
    onP2PMessage: (callback: P2PCallback) => {
      p2pCallbacks.push(callback);
      return () => {
        const index = p2pCallbacks.indexOf(callback);
        if (index !== -1) {
          p2pCallbacks.splice(index, 1);
        }
      };
    },
    sendToGuest: (guestId: string, message: P2PMessage) => {
      sentToGuest.push({ guestId, message });
    },
    sendToHost: (message: P2PMessage) => {
      sentToHost.push(message);
    },
    broadcastToAll: (message: P2PMessage) => {
      broadcasts.push(message);
    },
    broadcastToOthers: (_senderId: string, message: P2PMessage) => {
      broadcasts.push(message);
    },
  };

  return {
    manager: manager as unknown as CollaborationManager,
    p2pCallbacks,
    sentToGuest,
    sentToHost,
    broadcasts,
  };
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

console.log('Sync module verification tests\n');
console.log('='.repeat(60));

test('compound actions synchronize once and stale patches repair only their part', () => {
  const baseline = createTestProject();
  setProject(structuredClone(baseline), true);
  const host = createMockCollaborationManager({ clientId: 'host', isHost: true });
  const sender = new SyncManager(host.manager);
  splitNote('part-1', 0, 0.125);
  mergeNotes('part-1', [0, 1]);
  undoMidiPart('part-1');
  redoMidiPart('part-1');
  const expected = structuredClone(getProject().midiParts[0].notes);
  sender.disconnect();
  assert.equal(host.broadcasts.length, 4);
  setProject(structuredClone(baseline), true);
  const guest = createMockCollaborationManager({ clientId: 'guest', isHost: false });
  const receiver = new SyncManager(guest.manager);
  for (const patch of host.broadcasts) {
    guest.p2pCallbacks[0](patch);
    guest.p2pCallbacks[0](patch);
  }
  assert.deepEqual(getProject().midiParts[0].notes, expected);
  assert.equal(guest.sentToHost.length, 0);
  getProject().midiParts[0].notes[0].velocity = 3;
  guest.p2pCallbacks[0]({ ...host.broadcasts[0], id: 'stale' });
  assert.equal(guest.sentToHost[0].type, 'part-repair-request');
  assert.equal(getProject().midiParts[0].notes[0].velocity, 3);
  receiver.disconnect();
});

test('remote track removal clears last solo mutes without echoing local flags', () => {
  for (const remainingSolo of [false, true]) {
    const project = createTestProject();
    project.tracks[0].mutedBySolo = true;
    project.tracks.push({ ...createTrack('removed'), solo: true },
      { ...createTrack('manual'), mute: true, mutedBySolo: true });
    if (remainingSolo) project.tracks.push({ ...createTrack('other-solo'), solo: true });
    setProject(project, true);
    const mock = createMockCollaborationManager({ clientId: 'guest', isHost: false });
    const manager = new SyncManager(mock.manager);
    try {
      const message: ChangeMessage = { protocolVersion: 3, id: 'remove-solo', type: 'change',
        from: 'host', timestamp: 1, data: { change: { type: 'track-remove', trackId: 'removed',
          value: null, timestamp: 1, clientId: 'host' } } };
      mock.p2pCallbacks[0](message);
      mock.p2pCallbacks[0](message);
      assert.equal(project.tracks[0].mutedBySolo, remainingSolo);
      assert.equal(project.tracks.find(track => track.id === 'manual')?.mute, true);
      assert.deepEqual(buildPlaybackEvents(project).map(event => event.track.id), remainingSolo ? [] : ['track-1']);
      assert.equal(mock.sentToHost.length, 0);
      assert.equal(mock.broadcasts.length, 0);
    } finally { manager.disconnect(); }
  }
});

test('snapshot removal of last local solo clears automatic mutes and preserves manual mute', () => {
  for (const remainingSolo of [false, true]) {
    const local = createTestProject();
    local.tracks[0].mutedBySolo = true;
    local.tracks.push({ ...createTrack('removed'), solo: true },
      { ...createTrack('manual'), mute: true, mutedBySolo: true });
    if (remainingSolo) local.tracks.push({ ...createTrack('other-solo'), solo: true });
    setProject(local, true);
    const mock = createMockCollaborationManager({ clientId: 'guest', isHost: false });
    const manager = new SyncManager(mock.manager);
    const snapshot = createTestProject();
    snapshot.tracks.push(createTrack('manual'));
    if (remainingSolo) snapshot.tracks.push(createTrack('other-solo'));
    try {
      manager.applyProjectState(snapshot);
      const applied = getProject();
      assert.equal(applied.tracks[0].mutedBySolo, remainingSolo);
      assert.equal(applied.tracks.find(track => track.id === 'manual')?.mute, true);
      assert.equal(applied.tracks.find(track => track.id === 'manual')?.mutedBySolo, remainingSolo);
      assert.deepEqual(buildPlaybackEvents(applied).map(event => event.track.id), remainingSolo ? [] : ['track-1']);
      assert.equal(mock.sentToHost.length, 0);
      assert.equal(mock.broadcasts.length, 0);
      assert.equal(snapshot.tracks[0].mutedBySolo, false);
    } finally { manager.disconnect(); }
  }
});

test('SyncManager: applyProjectState migrates legacy timing without echoing changes', () => {
  const localProject = createTestProject();
  localProject.masterVolume = 0.4;
  setProject(localProject, true);

  const mock = createMockCollaborationManager({ clientId: 'guest-1', isHost: false });
  const manager = new SyncManager(mock.manager);

  manager.applyProjectState({
    version: 1,
    bpm: 90,
    timeSignature: [3, 4],
    tracks: [createTrack('legacy-track', 'Legacy Track')],
    midiParts: [],
    masterVolume: 0.9,
    masterPan: -0.1,
    masterEffects: [],
  });

  const project = getProject();

  assert.equal(project.version, 2);
  assert.equal(project.tracks[0].id, 'legacy-track');
  assert.equal(project.timing?.ppqn, 480);
  assert.deepEqual(project.timing?.timeSigMap[0], { tick: 0, num: 3, den: 4 });
  assert.equal(project.timing?.tempoMap[0].mpqn, Math.round(60000000 / 90));
  assert.equal(project.masterVolume, 0.4);
  assert.equal(mock.sentToHost.length, 0);

  manager.disconnect();
});

test('SyncManager: onGuestConnected sends JSON-safe initial project state', () => {
  const project = createTestProject() as Project & {
    self?: unknown;
    transient?: () => string;
    nested?: { value: string; callback?: () => string };
  };

  project.tracks[0].instrument = 'pad';
  project.self = project;
  project.transient = () => 'ignored';
  project.nested = {
    value: 'kept',
    callback: () => 'ignored',
  };

  setProject(project, true);

  const mock = createMockCollaborationManager({ clientId: 'host-1', isHost: true });
  const manager = new SyncManager(mock.manager);

  manager.onGuestConnected('guest-1');

  assert.equal(mock.sentToGuest.length, 1);
  assert.equal(mock.sentToGuest[0].guestId, 'guest-1');

  const message = mock.sentToGuest[0].message;
  assert.ok(message.data && typeof message.data === 'object' && 'projectState' in message.data);
  const projectState = message.data.projectState as Record<string, unknown>;

  assert.equal(message.type, 'initial-state');
  assert.ok(message.id.length > 0);
  assert.equal('self' in projectState, false);
  assert.equal('transient' in projectState, false);
  assert.equal('masterVolume' in projectState, false);
  assert.deepEqual(projectState.nested, { value: 'kept' });
  assert.doesNotThrow(() => JSON.stringify(projectState));
  assert.notEqual(projectState, project);
  const [shared] = projectState.tracks as Track[];
  assert.equal(shared.instrument, 'pad');
  assert.equal('mute' in shared || 'solo' in shared || 'mutedBySolo' in shared, false);

  manager.disconnect();
});

test('SyncManager: the song range stays local to each participant', () => {
  setProject(createTestProject(), true);
  const host = createMockCollaborationManager({ clientId: 'host', isHost: true });
  const sender = new SyncManager(host.manager);
  setSongRange({ startTick: 0, endTick: 1920 });
  setSongRange(null);
  setSongRange({ startTick: 1920, endTick: 3840 });
  assert.equal(host.broadcasts.length, 0, 'range changes send nothing');
  sender.onGuestConnected('guest');
  const data = host.sentToGuest[0].message.data as { projectState: Record<string, unknown> };
  assert.equal('exportRangeMeasureStart' in data.projectState || 'exportRangeMeasureEnd' in data.projectState, false);
  sender.disconnect();

  setProject(createTestProject(), true);
  setSongRange({ startTick: 0, endTick: 1920 });
  const guest = createMockCollaborationManager({ clientId: 'guest', isHost: false });
  const receiver = new SyncManager(guest.manager);
  const snapshot = { ...createTestProject(), exportRangeMeasureStart: 4, exportRangeMeasureEnd: 8 };
  receiver.applyProjectState(structuredClone(snapshot));
  assert.equal(getProject().exportRangeMeasureStart, null, 'the first baseline brings no range');
  setSongRange({ startTick: 1920, endTick: 3840 });
  receiver.applyProjectState(structuredClone(snapshot));
  assert.deepEqual([getProject().exportRangeMeasureStart, getProject().exportRangeMeasureEnd], [1, 2]);
  assert.equal(guest.sentToHost.length, 0);
  receiver.disconnect();
});

test('SyncManager: the buffer size stays with each participant', () => {
  const hostProject = createTestProject();
  hostProject.settings = { audioBufferSize: 256, later: 1 };
  setProject(hostProject, true);
  const host = createMockCollaborationManager({ clientId: 'host', isHost: true });
  const sender = new SyncManager(host.manager);
  setAudioBufferSize(512);
  assert.equal(host.broadcasts.length, 0, 'a setting change sends nothing ');
  sender.onGuestConnected('guest');
  const state = (host.sentToGuest[0].message.data as { projectState: { settings?: Record<string, unknown> } }).projectState;
  assert.deepEqual(state.settings, { later: 1 });
  assert.equal(getProject().settings?.audioBufferSize, 512, 'sending does not change the host song');
  sender.disconnect();

  const guest = createMockCollaborationManager({ clientId: 'guest', isHost: false });
  const fromOldHost = () => ({ ...createTestProject(), settings: { audioBufferSize: 64 } });
  const own = createTestProject();
  own.settings = { audioBufferSize: 1024 };
  setProject(own, true);
  const receiver = new SyncManager(guest.manager);
  receiver.applyProjectState(fromOldHost());
  assert.equal(getProject().settings?.audioBufferSize, 1024, 'the guest keeps its own size');
  assert.equal(guest.sentToHost.length, 0);
  receiver.disconnect();

  setProject(createTestProject(), true);
  const next = new SyncManager(createMockCollaborationManager({ clientId: 'guest', isHost: false }).manager);
  next.applyProjectState(fromOldHost());
  assert.equal(getProject().settings?.audioBufferSize, undefined, 'a guest without a choice stays on the default');
  next.disconnect();
});

test('SyncManager: distinct message IDs survive timestamp collisions', () => {
  setProject(createTestProject(), true);

  const mock = createMockCollaborationManager({ clientId: 'host-1', isHost: true });
  const manager = new SyncManager(mock.manager);
  const receivedChanges: RemoteChange[] = [];
  const timestamp = 1000;

  manager.onGuestChange('guest-1', (change) => receivedChanges.push(change));

  const createBpmMessage = (id: string, bpm: number): ChangeMessage => ({
    id,
    type: 'change',
    from: 'guest-1',
    timestamp,
    data: {
      change: {
        type: 'bpm',
        value: bpm,
        timestamp,
        clientId: 'guest-1',
      },
    },
  });

  mock.p2pCallbacks[0](createBpmMessage('message-1', 121));
  mock.p2pCallbacks[0](createBpmMessage('message-2', 122));
  mock.p2pCallbacks[0](createBpmMessage('message-1', 123));

  assert.deepEqual(receivedChanges.map((change) => change.value), [121, 122]);
  assert.deepEqual(mock.broadcasts.map((message) => message.id), ['message-1', 'message-2']);

  manager.disconnect();
});

test('SyncManager: disconnect releases P2P and store subscriptions', () => {
  const mock = createMockCollaborationManager({ clientId: 'guest-1', isHost: false });
  const manager = new SyncManager(mock.manager);
  const lifecycleState = manager as unknown as {
    pendingLocalChangeTimers: Map<string, ReturnType<typeof setTimeout>>;
  };

  assert.equal(mock.p2pCallbacks.length, 1);

  notifyProjectChange({ type: 'bpm', bpm: 121 });
  assert.equal(mock.sentToHost.length, 1);
  assert.equal(lifecycleState.pendingLocalChangeTimers.size, 1);

  manager.disconnect();

  assert.equal(mock.p2pCallbacks.length, 0);
  assert.equal(lifecycleState.pendingLocalChangeTimers.size, 0);

  const sentCountAfterDisconnect = mock.sentToHost.length;
  notifyProjectChange({ type: 'bpm', bpm: 122 });
  notifyTrackChange('track-1', { volume: 0.5 }, 'update');
  notifyMidiPartChange({ type: 'move', partId: 'part-1', newStartTick: 240 });
  notifyMidiNoteChange({
    type: 'update',
    partId: 'part-1',
    noteIndex: 0,
    changes: { velocity: 90 },
  });

  assert.equal(mock.sentToHost.length, sentCountAfterDisconnect);
  assert.doesNotThrow(() => manager.disconnect());
});

test('remote mixer winner cancels only its stale trailing timer and wins ties by client ID', () => {
  clock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  setProject(createTestProject(), true);
  const peer = createMockCollaborationManager({ clientId: 'host', isHost: true });
  const manager = new SyncManager(peer.manager);
  try {
    updateTrack('track-1', { pan: 0.1, volume: 0.4 });
    clock.timers.tick(5);
    updateTrack('track-1', { pan: 0.2, volume: 0.5 });
    const remote = (from: string, value: number) => peer.p2pCallbacks[0]({
      protocolVersion: 3, type: 'change', id: from, from, timestamp: 1005,
      data: { change: { type: 'channel-pan', trackId: 'track-1', value, timestamp: 1005, clientId: from } },
    });
    remote('z', 0.9);
    remote('a', 0.3);
    clock.timers.tick(300);
    const changes = peer.broadcasts.map(m => (m as ChangeMessage).data.change);
    assert.deepEqual(changes.filter(c => c.type === 'channel-pan').map(c => c.value), [0.1, 0.9, 0.9]);
    assert.deepEqual(changes.filter(c => c.type === 'channel-volume').map(c => c.value), [0.4, 0.5]);
    assert.equal(getProject().tracks[0].pan, 0.9);
    assert.equal(peer.sentToGuest.at(-1)?.guestId, 'a');
    assert.notEqual(peer.sentToGuest.at(-1)?.message.id, 'a');
  } finally { manager.disconnect(); clock.timers.reset(); }
});

test('rapid MIDI edits arrive in order and mixer keys deliver trailing values', () => {
  clock.timers.enable({ apis: ['setTimeout'] });
  try {
    for (const host of [false, true]) {
      setProject(createTestProject(), true);
      const mock = createMockCollaborationManager({ clientId: 'sender', isHost: host });
      const sender = new SyncManager(mock.manager);
      for (const pitch of [65, 67, 69]) {
        notifyMidiNoteChange({ type: 'add', partId: 'part-1', note: { note: pitch, velocity: 90, startTick: 0, durationTicks: 60 } });
      }
      notifyMidiNoteChange({ type: 'remove', partId: 'part-1', noteIndex: 2 });
      notifyTrackChange('track-1', { pan: 0.2 }, 'update');
      notifyTrackChange('track-1', { pan: 0.8 }, 'update');
      notifyTrackChange('track-1', { volume: 0.4 }, 'update');
      clock.timers.tick(100);
      const sent = host ? mock.broadcasts : mock.sentToHost;
      assert.equal(sent.length, 7);
      notifyTrackChange('track-1', { pan: 1 }, 'update');
      sender.disconnect();
      clock.timers.tick(100);
      assert.equal(sent.length, 7);
      const peer = createMockCollaborationManager({ clientId: 'receiver', isHost: !host });
      const receiver = new SyncManager(peer.manager);
      sent.forEach(message => peer.p2pCallbacks[0](message));
      assert.deepEqual(getProject().midiParts[0].notes.map(n => n.note), [60, 65, 69]);
      assert.equal(getProject().tracks[0].pan, 0.8);
      assert.equal(getProject().tracks[0].volume, 0.4);
      receiver.disconnect();
    }
  } finally { clock.timers.reset(); }
});

test('remote mixer deltas update the mixer graph without false timing events or echo', () => {
  setProject(createTestProject(), true);
  const mock = createMockCollaborationManager({ clientId: 'guest', isHost: false });
  const manager = new SyncManager(mock.manager);
  const projects: string[] = [];
  const tracks: string[] = [];
  const graph: string[] = [];
  const engine = playbackController.getEngine();
  const trackEffects = engine.updateTrackEffects;
  const masterEffects = engine.updateMasterEffects;
  const offP = subscribeToProjectChanges(e => projects.push(e.type));
  const offT = subscribeToTrackChanges(e => tracks.push(...Object.keys(e.changes)));
  try {
    engine.updateTrackEffects = id => { graph.push(id); };
    engine.updateMasterEffects = () => { graph.push('master'); };
    for (const [type, value] of [['channel-pan', -0.9], ['channel-effect', []], ['master-effect', []]] as const) {
      manager.applyChange({ type, trackId: 'track-1', value, timestamp: 1, clientId: 'host' });
    }
    assert.deepEqual(projects, ['master']);
    assert.deepEqual(tracks, ['pan', 'effects']);
    assert.deepEqual(graph, ['track-1', 'master']);
    assert.equal(mock.sentToHost.length, 0);
  } finally {
    engine.updateTrackEffects = trackEffects;
    engine.updateMasterEffects = masterEffects;
    offP(); offT(); manager.disconnect();
  }
});

test('live track add, property edits and removal reach peers without sharing audition flags', () => {
  for (const host of [true, false]) {
    const base = createTestProject();
    setProject(structuredClone(base), true);
    const mock = createMockCollaborationManager({ clientId: 'sender', isHost: host });
    const sender = new SyncManager(mock.manager);
    addTrack({ ...createTrack('new'), mute: true });
    addMidiPart({ ...base.midiParts[0], id: 'new-part', trackId: 'new' });
    updateTrack('new', { name: 'Pad', instrument: 'pad', solo: true });
    removeTrack('track-1');
    const sent = (host ? mock.broadcasts : mock.sentToHost) as ChangeMessage[];
    assert.deepEqual(sent.map(m => m.data.change.type), ['track-add','midi-part','channel-name','channel-instrument','midi-part','track-remove']);
    assert.ok(sent.every(m => m.protocolVersion === 3));
    sender.disconnect();
    setProject(structuredClone(base), true);
    const peer = createMockCollaborationManager({ clientId: 'receiver', isHost: !host });
    const receiver = new SyncManager(peer.manager);
    // Deliver the child before its parent and repeat the add message.
    [sent[1], sent[0], ...sent].forEach(m => peer.p2pCallbacks[0](m));
    const [lane] = getProject().tracks;
    assert.deepEqual(getProject().tracks.map(t => t.id), ['new']);
    assert.deepEqual([lane.name, lane.instrument, lane.mute, lane.solo], ['Pad','pad',false,false]);
    assert.deepEqual(getProject().midiParts.map(p => [p.id, p.trackId]), [['new-part', 'new']]);
    assert.equal(peer.sentToHost.length, 0);
    receiver.disconnect();
  }
});

test('MIDI program, mix and pitch bends reach peers, and an instrument change drops and restores the program', () => {
  resetAllHistoriesForTests();
  const base = createTestProject();
  const midiProgram = { instrument: 'piano', channels: [{ channel: 0, program: 40 }] };
  const midiMix = { volume: 1, pan: 0, channels: [{ channel: 0, volume: 90, pan: 64 }] };
  setProject(structuredClone(base), true);
  const host = createMockCollaborationManager({ clientId: 'sender', isHost: true });
  const sender = new SyncManager(host.manager);
  const pitchBends = [{ tick: 0, value: 12288, channel: 0 }];
  addTrack({ ...createTrack('strings'), midiProgram, midiMix });
  addMidiPart({ ...base.midiParts[0], id: 'bent', trackId: 'strings', pitchBends });
  editTrack('strings', { instrument: 'bass' });
  undoMidiPartLevel();
  splitMidiPart('bent', 0.125);
  const sent = JSON.parse(JSON.stringify(host.broadcasts)) as ChangeMessage[];
  sender.disconnect();
  const expected = getProject().midiParts.map(part => part.pitchBends);
  setProject(structuredClone(base), true);
  const guest = createMockCollaborationManager({ clientId: 'receiver', isHost: false });
  const receiver = new SyncManager(guest.manager);
  const lane = () => getProject().tracks.find(track => track.id === 'strings')!;
  const instruments = sent.findIndex(message => message.data.change.type === 'channel-instrument');
  sent.slice(0, instruments).forEach(message => guest.p2pCallbacks[0](message));
  assert.deepEqual([lane().midiProgram, lane().midiMix], [midiProgram, midiMix]);
  guest.p2pCallbacks[0](sent[instruments]);
  assert.equal(lane().midiProgram, undefined);
  sent.slice(instruments + 1).forEach(message => guest.p2pCallbacks[0](message));
  assert.deepEqual([lane().instrument, lane().midiProgram], ['piano', midiProgram]);
  assert.deepEqual(getProject().midiParts.map(part => part.pitchBends), expected);
  receiver.disconnect();
});

test('buffered clip operations respect removal, updates, missing parents and duplicates', () => {
  for (const host of [true, false]) {
    setProject(createTestProject(), true);
    const peer = createMockCollaborationManager({ clientId: 'self', isHost: host });
    const manager = new SyncManager(peer.manager);
    let sequence = 0;
    const receive = (type: RemoteChange['type'], target: string, value: unknown) => {
      const id = String(++sequence);
      const message: ChangeMessage = { protocolVersion: 3, type: 'change', id, from: 'other', timestamp: sequence,
        data: { change: { type, ...(type.startsWith('track') ? { trackId: target } : { partId: target }),
          value, timestamp: sequence, clientId: 'other' } } };
      peer.p2pCallbacks[0](message);
      peer.p2pCallbacks[0](message);
    };
    const add = (id: string, trackId: string) => receive('midi-part', id,
      { action: 'add', part: { id, trackId, startTick: 0, durationTicks: 100, notes: [] } });
    add('removed', 'parent');
    receive('midi-part', 'removed', { action: 'remove' });
    add('kept', 'parent');
    receive('midi-part', 'kept', { action: 'move', newStartTick: 99 });
    receive('track-add', 'parent', createTrack('parent'));
    add('orphan', 'gone');
    receive('track-remove', 'gone', null);
    receive('track-add', 'gone', createTrack('gone'));
    assert.deepEqual(getProject().midiParts.filter(p => p.id !== 'part-1').map(p => [p.id, p.startTick]), [['kept', 99]]);
    manager.disconnect();
  }
});

test('remote track overflow is accepted and host order converges after concurrent append', () => {
  const base = createTestProject();
  base.tracks = Array.from({ length: 10 }, (_, i) => createTrack(`t${i}`));
  base.midiParts[0].trackId = 't0';
  setProject(base, true);
  const peer = createMockCollaborationManager({ clientId: 'guest', isHost: false });
  const receiver = new SyncManager(peer.manager);
  const order = [...base.tracks.slice(0, 9).map(t => t.id), 'extra', 't9'];
  peer.p2pCallbacks[0]({ id: 'confirm', type: 'change', from: 'host', timestamp: 1, protocolVersion: 2,
    data: { trackOrder: order, change: { type: 'track-add', trackId: 'extra', value: createTrack('extra'), clientId: 'host', timestamp: 1 } } });
  assert.deepEqual(getProject().tracks.map(t => t.id), order);
  assert.throws(() => addTrack(createTrack('another')));
  receiver.disconnect();
});

test('SyncManager: master volume changes remain local', () => {
  setProject(createTestProject(), true);

  const mock = createMockCollaborationManager({ clientId: 'guest-1', isHost: false });
  const manager = new SyncManager(mock.manager);

  updateMasterVolume(0.5);

  assert.equal(getProject().masterVolume, 0.5);
  assert.equal(mock.sentToHost.length, 0);

  manager.disconnect();
});

for (const failure of ['signaling', 'peer']) {
  const manager = Object.create(CollaborationManager.prototype) as CollaborationManager;
  const closed: string[] = [];
  Object.assign(manager, {
    isHost: false, clientId: 'guest', roomCode: null,
    p2pMessageCallbacks: [], p2pReconnectTimers: new Map(), p2pReconnectAttempts: new Map(),
    signalingClient: {
      getRoom: async () => ({ allowJoin: true, hostId: 'host' }),
      joinRoom: async () => {
        assert.ok(isCollaborationSessionActive());
        if (failure === 'signaling') throw new Error('signaling failed');
        return { hostId: 'host' };
      },
      disconnect: () => closed.push('signaling'),
    },
    webRTCManager: { disconnect: () => closed.push('peer') },
    createWebRTCManager: () => ({ disconnect: () => closed.push('peer') }),
    connectToHost: async () => { throw new Error('peer failed'); },
  });
  setCollaborationManager(manager);
  try {
    await assert.rejects(manager.joinRoom('1234'), new RegExp(failure + ' failed'));
    test(`CollaborationManager: ${failure} failure releases project replacement guard`, () => {
      assert.equal(isCollaborationSessionActive(), false);
      assert.equal((manager as unknown as Record<string, unknown>).syncManager, null);
      assert.deepEqual(closed.sort(), ['peer', 'peer', 'signaling']);
    });
  } finally {
    setCollaborationManager(null);
  }
}

test('CollaborationManager: disconnect disposes the active SyncManager', () => {
  let syncDisconnectCount = 0;
  let webRTCDisconnectCount = 0;
  let signalingDisconnectCount = 0;

  const manager = Object.create(CollaborationManager.prototype) as CollaborationManager;
  const managerState = manager as unknown as Record<string, unknown>;
  Object.assign(managerState, {
    isHost: false,
    roomCode: null,
    syncManager: {
      disconnect: () => {
        syncDisconnectCount += 1;
      },
    },
    webRTCManager: {
      disconnect: () => {
        webRTCDisconnectCount += 1;
      },
    },
    signalingClient: {
      disconnect: () => {
        signalingDisconnectCount += 1;
      },
    },
    p2pMessageCallbacks: [],
    connectionStateCallbacks: [],
    seenP2PMessageIds: new Set<string>(),
    p2pReconnectTimers: new Map<string, number>(),
    p2pReconnectAttempts: new Map<string, number>(),
  });

  manager.disconnect();

  assert.equal(syncDisconnectCount, 1);
  assert.equal(webRTCDisconnectCount, 1);
  assert.equal(signalingDisconnectCount, 1);
  assert.equal(managerState.syncManager, null);
});

test('CollaborationManager: distinct message IDs survive timestamp collisions', () => {
  const receivedMessages: P2PMessage[] = [];
  const manager = Object.create(CollaborationManager.prototype) as CollaborationManager;
  const managerState = manager as unknown as Record<string, unknown>;
  Object.assign(managerState, {
    seenP2PMessageIds: new Set<string>(),
    p2pMessageCallbacks: [(message: P2PMessage) => receivedMessages.push(message)],
  });

  const dispatchP2PMessage = (
    manager as unknown as { dispatchP2PMessage: (message: P2PMessage) => void }
  ).dispatchP2PMessage.bind(manager);
  const baseMessage = {
    type: 'change' as const,
    from: 'guest-1',
    timestamp: 1000,
  };

  dispatchP2PMessage({ ...baseMessage, id: 'message-1' });
  dispatchP2PMessage({ ...baseMessage, id: 'message-2' });
  dispatchP2PMessage({ ...baseMessage, id: 'message-1' });

  assert.deepEqual(receivedMessages.map((message) => message.id), ['message-1', 'message-2']);
});

test('negotiated frames transfer a large Unicode score under a hard byte limit', () => {
  const state = createTestProject();
  state.tracks[0].name = '곡🎵'.repeat(2000);
  state.midiParts[0].notes = Array.from({ length: 10000 }, (_, startTick) =>
    ({ note: 60, velocity: 80, startTick, durationTicks: 4 }));
  const message: P2PMessage = { protocolVersion: 3, id: 'snapshot', type: 'initial-state', from: 'host',
    timestamp: 1, data: { projectState: state, isInitial: true } };
  const frames = encodeTransfer(message, 4096, true);
  const failures: string[] = [];
  const receiver = new FrameReceiver(() => failures.push('retry'));
  assert.ok(frames.length > 1 && frames.every(f => Buffer.byteLength(f) <= 4096));
  assert.deepEqual(frames.map(f => receiver.receive(f)).filter(Boolean), [message]);
  assert.equal(receiver.receive(frames[0]), undefined);
  assert.equal(receiver.receive(frames[2]), undefined);
  assert.deepEqual(failures, ['retry']);
  assert.throws(() => encodeTransfer(message, 4096, false), /Update required/);
  assert.deepEqual(frames.map(f => receiver.receive(f)).filter(Boolean), [message]);
  receiver.clear();
});

test('backpressure keeps snapshot frames before a queued delta and installs once', () => {
  const manager = new WebRTCManager('host', true, { iceServers: [] });
  const receiver = new FrameReceiver(() => assert.fail('unexpected incomplete transfer'));
  const delivered: string[] = [];
  const channel = {
    readyState: 'open', bufferedAmount: 0, close() {},
    onbufferedamountlow: () => {}, onmessage: (_event: { data: string }) => {},
    send(payload: string) {
      assert.ok(Buffer.byteLength(payload) <= 1000);
      const message = receiver.receive(payload);
      if (message) delivered.push(message.id);
      this.bufferedAmount += 300000;
    },
  };
  const transport = manager as unknown as {
    guestConnections: Map<string, unknown>; setupDataChannel(channel: unknown, id: string): void;
  };
  transport.guestConnections.set('guest', { dataChannel: channel, connection: { sctp: { maxMessageSize: 1000 }, close() {} } });
  transport.setupDataChannel(channel, 'guest');
  channel.onmessage({ data: JSON.stringify({ id: 'request', type: 'state-request', protocolVersion: 3, from: 'guest' }) });
  manager.sendToGuest('guest', { id: 'large', type: 'initial-state', from: 'host', timestamp: 1, data: '곡🎵'.repeat(2000) });
  manager.sendToGuest('guest', { id: 'edit', type: 'change', from: 'host', timestamp: 2 });
  for (let i = 0; i < 100 && delivered.length < 2; i++) {
    channel.bufferedAmount = 0;
    channel.onbufferedamountlow();
  }
  assert.deepEqual(delivered, ['large', 'edit']);
  manager.disconnect();
});

test('WebRTCManager: an oversized message cannot block later edits on an open channel', () => {
  const manager = new WebRTCManager('host', true, { iceServers: [] });
  const delivered: string[] = [];
  const channel = {
    readyState: 'connecting', bufferedAmount: 0,
    send(payload: string) {
      if (payload.length > 1000) throw new TypeError('Message too large');
      delivered.push(JSON.parse(payload).id);
    },
    close() {},
  };
  const peers = (manager as unknown as { guestConnections: Map<string, unknown> }).guestConnections;
  peers.set('peer', { dataChannel: channel });
  const snapshot: P2PMessage = { id: 'oversize', type: 'initial-state', from: 'host', timestamp: 1, data: 'x'.repeat(1024) };
  const edit: ChangeMessage = { id: 'note', type: 'change', from: 'host', timestamp: 2,
    data: { change: { type: 'midi-note', partId: 'part-1', value: { action: 'remove', noteIndex: 0 }, timestamp: 2, clientId: 'host' } } };
  const errors: unknown[][] = [];
  const originalError = console.error;
  try {
    console.error = (...args) => { errors.push(args); };
    manager.sendToGuest('peer', snapshot);
    channel.readyState = 'open';
    manager.sendToGuest('peer', edit);
    assert.deepEqual(delivered, ['note']);
    manager.sendToGuest('peer', { ...edit, id: 'next' });
    assert.deepEqual(delivered, ['note', 'next']);
    assert.equal(errors.length, 1);
    assert.deepEqual(errors[0][1], { type: 'initial-state', bytes: new TextEncoder().encode(JSON.stringify(snapshot)).byteLength });
  } finally {
    console.error = originalError;
    manager.disconnect();
  }
});

test('WebRTCManager: a channel closing during send retains the edit for the next flush', () => {
  const manager = new WebRTCManager('host', true, { iceServers: [] });
  const delivered: string[] = [];
  let interrupt = true;
  const channel = {
    readyState: 'open', bufferedAmount: 0,
    send(payload: string) {
      if (interrupt) {
        interrupt = false;
        channel.readyState = 'closed';
        throw new Error('Channel closed');
      }
      delivered.push(JSON.parse(payload).id);
    },
    close() {},
  };
  (manager as unknown as { guestConnections: Map<string, unknown> }).guestConnections.set('peer', { dataChannel: channel });
  try {
    const message: P2PMessage = { id: 'first', type: 'change', from: 'host', timestamp: 1 };
    manager.sendToGuest('peer', message);
    assert.deepEqual(delivered, []);
    channel.readyState = 'open';
    manager.sendToGuest('peer', { ...message, id: 'second' });
    assert.deepEqual(delivered, ['first', 'second']);
  } finally { manager.disconnect(); }
});

test('WebRTCManager: dispatches each data-channel message once for both roles', () => {
  const message: P2PMessage = {
    id: 'message-1',
    type: 'change',
    from: 'peer-1',
    timestamp: 1000,
  };

  for (const isHost of [false, true]) {
    const manager = new WebRTCManager(isHost ? 'host-1' : 'guest-1', isHost, { iceServers: [] });
    const receivedMessages: P2PMessage[] = [];
    const dataChannel = {} as RTCDataChannel;
    const setupDataChannel = (
      manager as unknown as {
        setupDataChannel: (channel: RTCDataChannel, peerId: string) => void;
      }
    ).setupDataChannel.bind(manager);

    manager.onMessage((receivedMessage) => receivedMessages.push(receivedMessage));
    setupDataChannel(dataChannel, 'peer-1');

    const handleMessage = (
      dataChannel as unknown as {
        onmessage: ((event: { data: string }) => void) | null;
      }
    ).onmessage;
    assert.ok(handleMessage);
    handleMessage({ data: JSON.stringify(message) });

    assert.deepEqual(receivedMessages, [message]);
    const pending = (manager as unknown as { pendingMessages: Map<string, P2PMessage[]> }).pendingMessages;
    pending.set('peer-1', [message]);
    manager.disconnect(true);
    assert.deepEqual(pending.get('peer-1'), [message]);

    // The same manager reconnects with one listener; old channel callbacks are inert.
    const nextChannel = {} as RTCDataChannel;
    setupDataChannel(nextChannel, 'peer-1');
    handleMessage({ data: JSON.stringify({ ...message, id: 'stale' }) });
    const nextMessage = { ...message, id: 'after-reconnect' };
    nextChannel.onmessage!({ data: JSON.stringify(nextMessage) } as MessageEvent);
    assert.deepEqual(receivedMessages, [message, nextMessage]);
    manager.disconnect();
    assert.equal(pending.size, 0);
  }
});

test('WebRTCManager: a broadcast is encoded once and shared by every guest', () => {
  const manager = new WebRTCManager('host', true, { iceServers: [] });
  const peers = (manager as unknown as { guestConnections: Map<string, unknown>; versions: Map<string, number> });
  const sent: string[][] = [];
  for (const id of ['a', 'b', 'c']) {
    const frames: string[] = [];
    sent.push(frames);
    peers.guestConnections.set(id, { connection: { sctp: { maxMessageSize: 1000 }, close() {} },
      dataChannel: { readyState: 'open', bufferedAmount: 0, close() {}, send: (p: string) => frames.push(p) } });
    peers.versions.set(id, 3);
  }
  const message: P2PMessage = { id: 'big', type: 'change', from: 'host', timestamp: 1, data: { text: 'x'.repeat(5000) } };
  manager.broadcastToAll(message);
  assert.ok(sent[0].length > 1);
  assert.deepEqual(sent[1], sent[0]);
  assert.deepEqual(sent[2], sent[0]);
  const receiver = new FrameReceiver(() => assert.fail('unexpected incomplete transfer'));
  assert.deepEqual(sent[2].map(frame => receiver.receive(frame)).filter(Boolean), [message]);
  manager.disconnect();
});

const sharedTodo = (id: string) => ({ id, title: id, completed: false,
  createdAt: '2026-01-02T03:04:05.000Z', updatedAt: '2026-01-02T03:04:05.000Z' });

test('the host never sends its Todo list and a Todo edit sends nothing', () => {
  const project = createTestProject();
  project.todos = [sharedTodo('host-only')];
  setProject(project, true);
  const mock = createMockCollaborationManager({ clientId: 'host', isHost: true });
  const manager = new SyncManager(mock.manager);
  try {
    manager.onGuestConnected('guest');
    const state = (mock.sentToGuest[0].message.data as { projectState: Record<string, unknown> }).projectState;
    assert.equal('todos' in state, false);
    addTodo('another');
    setTodoCompleted('host-only', true);
    assert.equal(mock.broadcasts.length, 0);
    assert.equal(mock.sentToGuest.length, 1);
    assert.equal(getProject().todos!.length, 2);
  } finally { manager.disconnect(); }
});

test('a guest starts a session with an empty list and keeps what it wrote on later host states', () => {
  const local = createTestProject();
  local.todos = [sharedTodo('own-song')];
  setProject(local, true);
  const mock = createMockCollaborationManager({ clientId: 'guest', isHost: false });
  const manager = new SyncManager(mock.manager);
  const hostState = () => ({ ...createTestProject(), todos: [sharedTodo('from-old-host'), null] });
  toastStore.getToasts().forEach(toast => toastStore.removeToast(toast.id));
  try {
    manager.requestInitialState();
    addTodo('before the first state');
    assert.equal(manager.applyProjectState(hostState()), true);
    assert.equal(getProject().todos, undefined);
    addTodo('written in the room');
    assert.equal(manager.applyProjectState(hostState()), true);
    assert.deepEqual(getProject().todos!.map(todo => todo.title), ['written in the room']);
    assert.deepEqual(mock.sentToHost.map(message => message.type), ['state-request']);
    assert.deepEqual(toastStore.getToasts(), []);
  } finally { manager.disconnect(); }

  // 방에 다시 들어가면 새 세션이다.
  const next = new SyncManager(createMockCollaborationManager({ clientId: 'guest', isHost: false }).manager);
  try {
    next.applyProjectState(createTestProject());
    assert.equal(getProject().todos, undefined);
  } finally { next.disconnect(); }
});

function threeTrackProject(): Project {
  const project = createTestProject();
  project.tracks = [createTrack('a', 'A'), { ...createTrack('b', 'B'), volume: 0.5,
    effects: [{ type: 'eq', enabled: true, params: { lowGain: 3 } }] }, createTrack('c', 'C')];
  project.midiParts = [{ id: 'part-1', trackId: 'b', startTick: 480, durationTicks: 960,
    notes: [{ note: 60, velocity: 100, startTick: 0, durationTicks: 480 }],
    controlChanges: [{ tick: 0, controller: 64, value: 127 }] }];
  return project;
}

const shared = () => structuredClone({
  tracks: getProject().tracks.map(({ id, name, volume, effects }) => ({ id, name, volume, effects })),
  parts: getProject().midiParts,
});

test('a track deletion, undo and redo reach the other side from either role', () => {
  for (const senderIsHost of [true, false]) {
    resetAllHistoriesForTests();
    setProject(threeTrackProject(), true);
    const sender = createMockCollaborationManager({ clientId: 'sender', isHost: senderIsHost });
    const sending = new SyncManager(sender.manager);
    removeTrackByUser('b');
    undoMidiPartLevel();
    redoMidiPartLevel();
    undoMidiPartLevel();
    const expected = shared();
    sending.disconnect();
    assert.deepEqual(expected.tracks.map(track => track.name), ['A', 'B', 'C']);

    setProject(threeTrackProject(), true);
    const receiver = createMockCollaborationManager({ clientId: 'receiver', isHost: !senderIsHost });
    const receiving = new SyncManager(receiver.manager);
    try {
      for (const message of senderIsHost ? sender.broadcasts : sender.sentToHost) receiver.p2pCallbacks[0](message);
      assert.deepEqual(shared(), expected, senderIsHost ? 'host to guest' : 'guest to host');
      if (!senderIsHost) {
        const last = receiver.broadcasts.filter(message => (message as ChangeMessage).data.change.type === 'track-add').at(-1);
        assert.deepEqual((last as ChangeMessage).data.trackOrder, expected.tracks.map(track => track.id));
      }
    } finally { receiving.disconnect(); }
  }
});

test('late messages for the deleted ID stay ignored and early parts wait for the restored track', () => {
  resetAllHistoriesForTests();
  setProject(threeTrackProject(), true);
  const sender = createMockCollaborationManager({ clientId: 'sender', isHost: true });
  const sending = new SyncManager(sender.manager);
  const oldTrack = structuredClone(getProject().tracks[1]);
  removeTrackByUser('b');
  undoMidiPartLevel();
  const expected = shared();
  sending.disconnect();
  const messages = sender.broadcasts as ChangeMessage[];
  const [remove, add, part] = [
    messages.find(message => message.data.change.type === 'track-remove')!,
    messages.find(message => message.data.change.type === 'track-add')!,
    messages.filter(message => message.data.change.type === 'midi-part').at(-1)!,
  ];
  const late = (id: string, change: Omit<RemoteChange, 'timestamp' | 'clientId'>): ChangeMessage => ({
    protocolVersion: 3, id, type: 'change', from: 'sender', timestamp: 1,
    data: { change: { ...change, timestamp: 1, clientId: 'sender' } } });

  setProject(threeTrackProject(), true);
  const guest = createMockCollaborationManager({ clientId: 'guest', isHost: false });
  const receiving = new SyncManager(guest.manager);
  try {
    const receive = guest.p2pCallbacks[0];
    receive(remove);
    receive(part); // 트랙보다 먼저 도착한 파트는 기다린다.
    assert.equal(getProject().midiParts.length, 0);
    receive(add);
    receive(late('old-track', { type: 'track-add', trackId: 'b', value: oldTrack }));
    receive(late('old-part', { type: 'midi-part', partId: 'stale', trackId: 'b', value: { action: 'add',
      part: { id: 'stale', trackId: 'b', startTick: 0, durationTicks: 960, notes: [] } } }));
    assert.deepEqual(shared(), expected);
  } finally { receiving.disconnect(); }
});

test('the host uses a guest track order only to place the added track', () => {
  const cases: Array<[unknown, string[]]> = [
    [['a', 'new', 'b'], ['c', 'a', 'new', 'b']],
    [['gone', 'a', 'gone-too', 'new'], ['c', 'a', 'new', 'b']],
    [['new', 'a', 'b', 'c'], ['new', 'c', 'a', 'b']],
    [['gone', 'new'], ['new', 'c', 'a', 'b']],
    [undefined, ['c', 'a', 'b', 'new']],
    ['a,new', ['c', 'a', 'b', 'new']],
    [['a', 'b'], ['c', 'a', 'b', 'new']],
    [[1, null, 'new'], ['new', 'c', 'a', 'b']],
  ];
  for (const [index, [trackOrder, expected]] of cases.entries()) {
    const project = createTestProject();
    project.tracks = ['c', 'a', 'b'].map(id => createTrack(id));
    project.midiParts = [];
    setProject(project, true);
    const host = createMockCollaborationManager({ clientId: 'host', isHost: true });
    const manager = new SyncManager(host.manager);
    try {
      host.p2pCallbacks[0]({ protocolVersion: 3, id: `add-${index}`, type: 'change', from: 'guest', timestamp: 1,
        data: { change: { type: 'track-add', trackId: 'new', value: createTrack('new'), timestamp: 1, clientId: 'guest' },
          ...(trackOrder !== undefined && { trackOrder }) } });
      assert.deepEqual(getProject().tracks.map(track => track.id), expected, `case ${index}`);
    } finally { manager.disconnect(); }
  }
});

test('a guest sends the track order only for a track that is not last, and undo of its own tempo is shared', () => {
  resetAllHistoriesForTests();
  setProject(createTestProject(), true);
  const guest = createMockCollaborationManager({ clientId: 'guest', isHost: false });
  const manager = new SyncManager(guest.manager);
  try {
    addTrack(createTrack('tail'));
    assert.equal((guest.sentToHost.at(-1) as ChangeMessage).data.trackOrder, undefined);
    editBpm(90);
    undoMidiPartLevel();
    const tempo = (guest.sentToHost as ChangeMessage[]).filter(message => message.data.change.type === 'bpm');
    assert.deepEqual(tempo.map(message => message.data.change.value), [90, 120]);
  } finally { manager.disconnect(); }
});

const audioTrack: Track = { ...createTrack('audio-1', 'Audio 1'), kind: 'audio', instrument: 'audio' };
const audioClip: AudioClip = { id: 'clip-1', trackId: 'audio-1', soundId: 'sound-1', startTick: 0, offsetSeconds: 0,
  durationSeconds: 2, gain: 1, fadeInSeconds: 0, fadeOutSeconds: 0 };
const soundInfo = { id: 'sound-1', file: 'sound-1.wav', originalName: 'take.wav', sampleRate: 8000, channels: 1,
  frames: 16000, byteLength: 32044 };
const projectWithSound = (): Project => ({ ...createTestProject(), audioFiles: [{ ...soundInfo }] });
const sharedAudio = () => structuredClone({
  kinds: getProject().tracks.map(track => track.kind), clips: getProject().audioClips,
  sounds: getProject().audioFiles,
});

/** 한쪽에서 편집하며 보낸 메시지를 모읍니다. */
function recordAudioEdits(isHost: boolean, edit: () => void) {
  resetAllHistoriesForTests();
  setProject(projectWithSound(), true);
  const side = createMockCollaborationManager({ clientId: 'sender', isHost });
  const manager = new SyncManager(side.manager);
  try {
    edit();
    return { messages: (isHost ? side.broadcasts : side.sentToHost) as ChangeMessage[], expected: sharedAudio() };
  } finally { manager.disconnect(); }
}

function receive(isHost: boolean, messages: P2PMessage[]) {
  setProject(createTestProject(), true);
  const side = createMockCollaborationManager({ clientId: 'receiver', isHost });
  const manager = new SyncManager(side.manager);
  try {
    for (const message of messages) side.p2pCallbacks[0](message);
    return side;
  } finally { manager.disconnect(); }
}

test('audio tracks and clip edits reach the other side in both directions', () => {
  for (const senderIsHost of [true, false]) {
    const sent = recordAudioEdits(senderIsHost, () => {
      addTracksByUser([structuredClone(audioTrack)], [], [{ ...audioClip }]);
      editAudioClips([{ before: findAudioClip('clip-1')!, after: { ...findAudioClip('clip-1')!, startTick: 960 } }]);
      editAudioClips([{ before: null, after: { ...audioClip, id: 'clip-2', startTick: 3840 } }]);
      removeSelection(['clip-1']);
      undoMidiPartLevel();
    });
    receive(!senderIsHost, sent.messages);
    assert.deepEqual(sharedAudio(), sent.expected, senderIsHost ? 'host to guest' : 'guest to host');
    assert.equal(getAudioClips().length, 2);
  }
});

test('a clip that arrives before its track waits for it, and a late update does not revive a removed clip', () => {
  const sent = recordAudioEdits(true, () => {
    addTracksByUser([structuredClone(audioTrack)], [], [{ ...audioClip }]);
    editAudioClips([{ before: findAudioClip('clip-1')!, after: { ...findAudioClip('clip-1')!, gain: 0.5 } }]);
    removeSelection(['clip-1']);
  });
  const [trackAdd, clipAdd, update, remove] = sent.messages;
  receive(false, [clipAdd, trackAdd]);
  assert.deepEqual(getAudioClips().map(clip => clip.id), ['clip-1']);
  receive(false, [trackAdd, clipAdd, remove, update]);
  assert.equal(getAudioClips().length, 0);
});

test('the initial snapshot carries audio tracks, clips and sound information', () => {
  const sent = recordAudioEdits(true, () => addTracksByUser([structuredClone(audioTrack)], [], [{ ...audioClip }]));
  const host = createMockCollaborationManager({ clientId: 'host', isHost: true });
  const sender = new SyncManager(host.manager);
  sender.onGuestConnected('guest');
  sender.disconnect();
  receive(false, [host.sentToGuest[0].message]);
  assert.deepEqual(sharedAudio(), sent.expected);
});

test('a change type from a newer version is ignored', () => {
  setProject(createTestProject(), true);
  const before = structuredClone(getProject());
  const side = receive(true, [{ protocolVersion: 3, id: 'future', type: 'change', from: 'guest', timestamp: 1,
    data: { change: { type: 'future-change', value: {}, timestamp: 1, clientId: 'guest' } } } as unknown as P2PMessage]);
  assert.deepEqual(getProject().tracks, before.tracks);
  assert.equal(side.broadcasts.length, 1);
});

console.log('\n' + '='.repeat(60));
console.log(`Tests: ${testCount}, Passed: ${passCount}, Failed: ${failCount}`);

if (failCount > 0) {
  process.exitCode = 1;
}
