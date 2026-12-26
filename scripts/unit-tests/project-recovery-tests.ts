import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFakeIndexedDB, FakeKeyRange } from './recovery-fake-idb';
import { createRecoveryBackend } from '../../src/core/recovery/recoveryStore';
import { fromRecoveryRecords, toRecoveryRecords, RECOVERY_FORMAT_VERSION } from '../../src/core/recovery/recoveryRecords';
import { createRecoveryWriter } from '../../src/core/recovery/recoveryWriter';
import { detectProjectChanges } from '../../src/core/recovery/recoveryChangeDetector';
import { createRecoveryOffers } from '../../src/core/recovery/recoveryOffers';
import { createPagePresence, type PagePresence } from '../../src/core/recovery/pagePresence';
import { quickSaveNativeProject } from '../../src/components/Toolbar/projectFiles';
import { checkLoadableProject, getProject, setProject } from '../../src/store/projectState';
import { setExportRangeMeasure, updateBpm, updateMasterVolume, updateTimeSignature } from '../../src/store/projectActions';
import { updateTrack, addEffectToTrack } from '../../src/store/actions/trackActions';
import { addNoteToMidiPart } from '../../src/store/actions/noteActions';
import { addMidiPart, updateMidiPart } from '../../src/store/midiPartActions';
import { undoMidiPart, redoMidiPart } from '../../src/store/projectStore';
import type { Project } from '../../src/types/project';

const note = (startTick: number) => ({ startTick, durationTicks: 120, note: 60, velocity: 100 });
function project(noteCount = 3): Project {
  return {
    version: 2,
    timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 500000 }], timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
    tracks: [{ id: 't', name: 'Lead', instrument: 'piano', volume: 0.8, pan: 0, effects: [], solo: false, mute: false, mutedBySolo: false }],
    midiParts: [{
      id: 'p', trackId: 't', startTick: 0, durationTicks: 1920,
      notes: Array.from({ length: noteCount }, (_, i) => note(i)),
      controlChanges: [{ tick: 0, controller: 64, value: 127 }],
    }],
    masterVolume: 0.8, masterPan: 0, masterEffects: [],
  };
}
const settle = async () => {
  for (let i = 0; i < 60; i++) await new Promise(resolve => setImmediate(resolve));
};

function setup() {
  const idb = createFakeIndexedDB();
  return { idb: idb.control, backend: createRecoveryBackend(idb.factory, FakeKeyRange) };
}
type Backend = ReturnType<typeof setup>['backend'];
const write = (backend: Backend, copyId: string, sequence: number, content: Project, keepFrom: number, savedAt = sequence, chunk = 2) =>
  backend.write({ copyId, sequence }, toRecoveryRecords(content, copyId, savedAt, chunk), keepFrom).done;
const stored = async (backend: Backend, copyId: string, sequence: number) =>
  fromRecoveryRecords(await backend.read({ copyId, sequence })).project;

test('records split notes into chunks and keep a snapshot of the moment they were made', () => {
  const source = project(5);
  const records = toRecoveryRecords(source, 'Song', 7, 2);
  assert.equal(records.length, 4);
  source.tracks[0].name = 'renamed';
  source.timing!.tempoMap[0].mpqn = 1;
  source.midiParts[0].startTick = 99;
  source.midiParts[0].notes.push(note(9));
  const { header, project: restored } = fromRecoveryRecords(structuredClone(records));
  assert.deepEqual(restored, project(5));
  assert.deepEqual([header.formatVersion, header.projectName, header.savedAt, header.trackCount, header.noteCount],
    [RECOVERY_FORMAT_VERSION, 'Song', 7, 1, 5]);
  assert.throws(() => fromRecoveryRecords(structuredClone(records.slice(0, -1))));
});

test('a new copy replaces the old one atomically and keeps exactly the previous good one', async () => {
  const { backend, idb } = setup();
  await write(backend, 'a.1', 1, project(3), 0);
  await write(backend, 'a.1', 2, project(4), 1);
  await write(backend, 'a.1', 3, project(5), 2);
  assert.deepEqual((await backend.list()).map(key => key.sequence), [2, 3]);
  // 헤더 다음 묶음에서 용량 초과: 새 사본은 흔적 없이 사라지고 이전 두 개가 남습니다.
  const before = idb.keys();
  idb.failPutAt = idb.puts + 2;
  await assert.rejects(write(backend, 'a.1', 4, project(9), 3), { name: 'QuotaExceededError' });
  assert.deepEqual(idb.keys(), before);
  assert.equal((await stored(backend, 'a.1', 3)).midiParts[0].notes.length, 5);
});

test('an interrupted write leaves the previous copy readable', async () => {
  const { backend, idb } = setup();
  await write(backend, 'a.1', 1, project(3), 0);
  const before = idb.keys();
  const pending = backend.write({ copyId: 'a.1', sequence: 2 }, toRecoveryRecords(project(50), 'a', 2, 2), 1);
  await new Promise(resolve => setImmediate(resolve));
  pending.abort();
  await assert.rejects(pending.done);
  await settle();
  assert.deepEqual(idb.keys(), before);
  assert.equal((await stored(backend, 'a.1', 1)).midiParts[0].notes.length, 3);
});

function writerSetup() {
  const storage = setup();
  let time = 0;
  let timers: Array<{ at: number; run: () => void }> = [];
  const failures: unknown[] = [];
  const content = project(1);
  const writer = createRecoveryWriter({
    backend: storage.backend, pageId: 'me', project: content, onFailure: error => failures.push(error),
    now: () => time, debounceMs: 1000, maxWaitMs: 5000,
    setTimer: (run, delay) => {
      const timer = { at: time + delay, run };
      timers.push(timer);
      return timer;
    },
    clearTimer: timer => { timers = timers.filter(item => item !== timer); },
  });
  const advance = async (ms: number) => {
    const end = time + ms;
    for (;;) {
      const next = timers.filter(item => item.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter(item => item !== next);
      time = next.at;
      next.run();
      await settle();
    }
    time = end;
    await settle();
  };
  const copies = async () => (await storage.backend.list()).map(key => `${key.copyId}:${key.sequence}`);
  return { ...storage, writer, content, failures, advance, copies, timers: () => timers.length };
}

test('writes after a quiet period, within the maximum wait, and never without a change', async () => {
  const t = writerSetup();
  await t.advance(60_000);
  t.writer.flush();
  t.writer.flush(true);
  assert.deepEqual([t.timers(), t.idb.puts], [0, 0]);
  t.writer.edit();
  await t.advance(999);
  assert.deepEqual(await t.copies(), []);
  await t.advance(1);
  assert.deepEqual(await t.copies(), ['me.1:1']);
  // 계속 편집해도 최대 대기 안에 한 번은 씁니다.
  const puts = t.idb.puts;
  for (let elapsed = 0; elapsed < 4500; elapsed += 500) {
    t.writer.edit();
    await t.advance(500);
  }
  assert.equal(t.idb.puts, puts);
  t.writer.edit();
  await t.advance(500);
  assert.ok(t.idb.puts > puts);
  const settled = t.idb.puts;
  await t.advance(60_000);
  t.writer.flush();
  assert.deepEqual([t.timers(), t.idb.puts], [0, settled]);
});

test('reports a storage failure once per streak and keeps trying', async () => {
  const t = writerSetup();
  t.idb.failOpen = true;
  for (let i = 0; i < 3; i++) {
    t.writer.edit();
    await t.advance(1000);
  }
  assert.equal(t.failures.length, 1);
  await t.advance(60_000);
  assert.equal(t.timers(), 0, 'no retry loop while nothing changes');
  t.idb.failOpen = false;
  t.writer.edit();
  await t.advance(1000);
  assert.equal((await t.copies()).length, 1);
  t.idb.failPutAt = t.idb.puts + 1;
  for (let i = 0; i < 2; i++) {
    t.writer.edit();
    await t.advance(1000);
  }
  assert.equal(t.failures.length, 2);
  assert.equal((await t.copies()).length, 1, 'the last good copy survives');
});

test('a successful save removes the copy, a failed one changes nothing, the next edit starts again', async () => {
  const t = writerSetup();
  t.writer.edit();
  await t.advance(1000);
  t.writer.beginSave(); // 취소되거나 실패한 저장은 done을 부르지 않습니다.
  await settle();
  assert.equal((await t.copies()).length, 1);
  assert.equal(t.writer.hasUnsavedChanges(), true);
  t.writer.beginSave().done('Song');
  await settle();
  assert.deepEqual(await t.copies(), []);
  assert.equal(t.writer.hasUnsavedChanges(), false);
  t.writer.edit();
  await t.advance(1000);
  assert.equal((await t.copies()).length, 1);
  const [key] = await t.backend.list();
  assert.equal(fromRecoveryRecords(await t.backend.read(key)).header.projectName, 'Song');
});

test('a save before the debounce elapses leaves no copy', async () => {
  const t = writerSetup();
  t.writer.edit();
  t.writer.beginSave().done();
  await t.advance(10_000);
  assert.deepEqual([await t.copies(), t.idb.puts], [[], 0]);
});

test('edits made while a save runs stay covered', async () => {
  const t = writerSetup();
  t.writer.edit();
  await t.advance(1000);
  const save = t.writer.beginSave();
  t.content.tracks[0].name = 'after the save started';
  t.writer.edit();
  save.done();
  await t.advance(1000);
  const keys = await t.backend.list();
  const latest = keys.sort((a, b) => b.sequence - a.sequence)[0];
  assert.equal((await stored(t.backend, latest.copyId, latest.sequence)).tracks[0].name, 'after the save started');
  assert.equal(t.writer.hasUnsavedChanges(), true);
});

test('replacing the project flushes the old one to its own copy and the new one does not overwrite it', async () => {
  const t = writerSetup();
  t.writer.edit();
  t.writer.replaceDocument(project(2));
  await t.advance(10_000);
  assert.deepEqual(await t.copies(), ['me.1:1']);
  t.writer.edit();
  await t.advance(1000);
  assert.deepEqual(await t.copies(), ['me.1:1', 'me.2:1']);
  t.writer.beginSave().done();
  await settle();
  assert.deepEqual(await t.copies(), ['me.1:1'], 'saving the new project keeps the unsaved older one');
});

test('pagehide replaces a half finished write with one that is complete', async () => {
  const t = writerSetup();
  t.writer.edit();
  t.writer.flush();
  t.writer.flush(true);
  await settle();
  assert.equal((await t.copies()).length, 1);
  assert.equal(t.failures.length, 0);
});

test('pagehide does not restart the write that beforeunload began', async () => {
  const t = writerSetup();
  t.writer.edit();
  t.writer.flush(true);
  t.writer.flush(true);
  await settle();
  assert.deepEqual(await t.copies(), ['me.1:1'], 'the first write is kept');
  t.writer.edit();
  t.writer.flush(true);
  t.writer.edit();
  t.writer.flush(true);
  await settle();
  assert.deepEqual(await t.copies(), ['me.1:1', 'me.1:3'], 'a later edit replaces the write in progress');
  assert.equal(t.failures.length, 0);
});

test('a recovered project keeps its source until it is stored again', async () => {
  const t = writerSetup();
  await write(t.backend, 'gone.1', 1, project(1), 0);
  t.idb.failPutAt = t.idb.puts + 1;
  t.writer.adopt('gone.1', 'Old');
  await settle();
  assert.deepEqual(await t.copies(), ['gone.1:1']);
  assert.equal(t.writer.hasUnsavedChanges(), true);
  t.idb.failPutAt = Infinity;
  t.writer.edit();
  await t.advance(1000);
  assert.deepEqual((await t.copies()).map(copy => copy.split(':')[0]), ['me.1']);
});

test('only real edits of the project content are reported', () => {
  setProject(project(1));
  let edits = 0;
  let replaced = 0;
  let guest = false;
  let animating = false;
  const detector = detectProjectChanges({
    onEdit: () => edits++, onReplace: () => replaced++, isGuest: () => guest, isMixerAnimating: () => animating,
  });
  const counted = (work: () => void) => {
    const before = edits;
    work();
    return edits > before;
  };
  try {
    assert.equal(counted(() => setProject(project(2))), false, 'opening a file');
    assert.equal(replaced, 1);
    assert.equal(counted(() => setExportRangeMeasure(1, 2)), false, 'locator');
    assert.equal(counted(() => updateBpm(120)), false, 'unchanged tempo');
    assert.equal(counted(() => updateTimeSignature([4, 4])), false, 'unchanged meter');
    assert.equal(counted(() => detector.runWithoutEdits(() => updateTrack('t', { name: 'Demo' }))), false, 'demo song');
    assert.equal(counted(() => addNoteToMidiPart('p', note(500))), true, 'note');
    assert.equal(counted(() => undoMidiPart('p')), true, 'undo');
    assert.equal(counted(() => redoMidiPart('p')), true, 'redo');
    assert.equal(counted(() => updateMidiPart('p', { startTick: 480 })), true, 'clip');
    assert.equal(counted(() => addMidiPart({ id: 'q', trackId: 't', startTick: 1920, durationTicks: 480, notes: [] })), true);
    assert.equal(counted(() => updateTrack('t', { volume: 0.5 })), true, 'mixer');
    assert.equal(counted(() => addEffectToTrack('t', { type: 'delay', enabled: true, params: {} })), true, 'effect');
    assert.equal(counted(() => updateMasterVolume(0.3)), true, 'master');
    assert.equal(counted(() => updateBpm(90)), true, 'tempo');
    assert.equal(counted(() => updateTimeSignature([3, 4])), true, 'meter');
    animating = true;
    assert.equal(counted(() => { updateTrack('t', { volume: 0.1, pan: 1 }); updateMasterVolume(0.1); }), false, 'party time');
    assert.equal(counted(() => updateTrack('t', { name: 'x' })), true);
    animating = false;
    guest = true;
    assert.equal(counted(() => addNoteToMidiPart('p', note(900))), false, 'guest edit');
    assert.equal(counted(() => setProject(project(4))), false, 'host project');
    guest = false;
    assert.equal(counted(() => addNoteToMidiPart('p', note(900))), true, 'after leaving');
  } finally {
    detector.dispose();
  }
});

const presenceOf = (open: string[] = []) => {
  const state = { released: false };
  const presence: PagePresence = {
    claim: async ids => ids.filter(id => !open.includes(id)),
    release: () => { state.released = true; },
  };
  return { presence, state };
};
function offersFor(backend: Backend, presence: PagePresence) {
  let unreadable = 0;
  const offers = createRecoveryOffers({
    backend, presence, pageId: 'me', validate: checkLoadableProject, onUnreadable: () => unreadable++,
  });
  return { offers, unreadable: () => unreadable };
}

test('offers only closed pages, newest first, and keeps three', async () => {
  const { backend } = setup();
  for (const [copyId, savedAt] of [['a.1', 1], ['b.1', 5], ['c.1', 3], ['d.1', 4], ['e.1', 2], ['open.1', 9], ['me.1', 9]] as const) {
    await write(backend, copyId, 1, project(2), 0, savedAt);
  }
  const { presence, state } = presenceOf(['open']);
  const { offers } = offersFor(backend, presence);
  const first = await offers.start();
  assert.deepEqual([first?.copyId, first?.trackCount, first?.noteCount], ['b.1', 1, 2]);
  assert.deepEqual((await backend.list()).map(key => key.copyId).sort(), ['b.1', 'c.1', 'd.1', 'me.1', 'open.1']);
  assert.equal((await offers.discardAndContinue())?.copyId, 'd.1');
  offers.later();
  assert.equal(state.released, true);
  assert.deepEqual((await backend.list()).map(key => key.copyId).sort(), ['c.1', 'd.1', 'me.1', 'open.1']);
});

test('falls back to the previous copy, reports an unreadable one once, and leaves newer formats alone', async () => {
  const { backend, idb } = setup();
  await write(backend, 'a.1', 1, project(2), 0, 10);
  await write(backend, 'a.1', 2, project(5), 1, 20);
  idb.overwrite(['a.1', 2, 1], { segments: null });
  for (const [copyId, savedAt] of [['b.1', 5], ['c.1', 4]] as const) {
    await write(backend, copyId, 1, project(1), 0, savedAt);
    idb.overwrite([copyId, 1, 0], 'garbage');
  }
  await write(backend, 'new.1', 1, project(1), 0, 99);
  const header = await backend.readHeader({ copyId: 'new.1', sequence: 1 }) as object;
  idb.overwrite(['new.1', 1, 0], { ...header, formatVersion: RECOVERY_FORMAT_VERSION + 1 });
  const { offers, unreadable } = offersFor(backend, presenceOf().presence);
  const offer = await offers.start();
  assert.deepEqual([offer?.copyId, offer?.noteCount, offer?.savedAt], ['a.1', 2, 10]);
  assert.equal(unreadable(), 1);
  assert.equal((await offers.take())?.midiParts[0].notes.length, 2);
  assert.deepEqual([...new Set((await backend.list()).map(key => key.copyId))].sort(), ['a.1', 'new.1']);
});

test('a copy that fails project validation is dropped instead of crashing', async () => {
  const { backend } = setup();
  const broken = project(1);
  broken.midiParts[0].trackId = 'missing';
  await write(backend, 'a.1', 1, broken, 0);
  const { offers, unreadable } = offersFor(backend, presenceOf().presence);
  assert.equal(await offers.start(), null);
  assert.deepEqual([unreadable(), await backend.list()], [1, []]);
  assert.equal(getProject().midiParts.some(part => part.trackId === 'missing'), false);
});

test('without Web Locks a page that answers on the channel is treated as open', async () => {
  const channels: BroadcastChannel[] = [];
  class Tracked extends BroadcastChannel {
    constructor(name: string) { super(name); channels.push(this); }
  }
  createPagePresence('open', null, Tracked, 100);
  const mine = createPagePresence('me', null, Tracked, 100);
  assert.deepEqual(await mine.claim(['open', 'closed']), ['closed']);
  channels.forEach(channel => channel.close());
});

test('with Web Locks a page holding its lock is open and a claimed page is not claimed twice', async () => {
  const held = new Set<string>();
  const locks = {
    request(name: string, options: unknown, callback?: (lock: object | null) => unknown) {
      const run = (callback ?? options) as (lock: object | null) => unknown;
      if (held.has(name)) return Promise.resolve(run(null));
      held.add(name);
      return Promise.resolve(run({ name })).finally(() => held.delete(name));
    },
  } as unknown as LockManager;
  createPagePresence('open', locks);
  const first = createPagePresence('first', locks);
  const second = createPagePresence('second', locks);
  assert.deepEqual(await first.claim(['open', 'closed', 'other']), ['closed', 'other']);
  assert.deepEqual(await second.claim(['closed', 'other']), []);
  first.release('closed');
  await settle();
  assert.deepEqual(await second.claim(['closed', 'other']), ['other']);
});

test('a desktop save that fails never reports success', async () => {
  const reported: string[] = [];
  const api = (fails: boolean) => ({
    saveFileHandle: async () => {
      if (fails) throw new Error('disk full');
      return { success: true };
    },
    saveFile: async () => ({ canceled: true }),
  });
  const file = { generation: 1, name: 'Song', midiFileName: 'Song.mid', jsonHandle: '/music/Song.json' };
  await assert.rejects(quickSaveNativeProject(api(true), file, '{}', new Uint8Array(), () => {}, () => true, () => reported.push('Song')));
  assert.deepEqual(reported, []);
  await quickSaveNativeProject(api(false), file, '{}', new Uint8Array(), () => {}, () => true, () => reported.push('Song'));
  assert.deepEqual(reported, ['Song']);
});
