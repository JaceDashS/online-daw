import assert from 'node:assert/strict';
import '../../src/core/audio/playbackAudioEngine';
import { playbackController as controller } from '../../src/core/audio/PlaybackController';
import { addNoteToMidiPart, getProject, removeNoteFromMidiPart, setProject, updateBpm, updateTrack } from '../../src/store/projectStore';
import type { Project } from '../../src/types/project';

// Exercise the public transport methods without a real-time clock or a browser.
Object.assign(globalThis, { window: { setInterval: () => 1, clearInterval() {} } });
const engine = controller.getEngine();
const submitted = new Set<number>([1.5]);
const metronome = {
  setTiming() {},
  clearScheduledTicks() { submitted.clear(); },
  scheduleTicks(start: number, end: number) {
    for (let beat = Math.ceil(start * 2) / 2; beat < end; beat += 0.5) submitted.add(beat);
  },
};
Object.assign(controller, { metronome, isPlaying: true });
let resume!: () => void;
Object.assign(engine, {
  stopAll() {}, dispose: async () => {}, getCurrentTime: () => 0,
  ensureRunning: () => new Promise<void>(resolve => { resume = resolve; }),
});
controller.setMetronomeEnabled(true);
const seek = controller.seek(1, getProject());
assert.equal(submitted.size, 0, 'seek clears pre-seek beats before resuming');
resume();
await seek;
assert.deepEqual([...submitted], [1, 1.5], 'revisited beats are submitted again');
const nextSeek = controller.seek(0, getProject());
assert.equal(submitted.size, 0);
resume();
await nextSeek;
await controller.dispose();
assert.equal(submitted.size, 0, 'dispose clears future beats');
console.log('PASS metronome seek and disposal lifecycle');

const project: Project = {
  ...getProject(),
  timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 500000 }], timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
  tracks: [{ id: 't', name: 'Test', instrument: 'pad', mute: false, solo: false, mutedBySolo: false, pan: 0, volume: 1, effects: [] }],
  midiParts: [{ id: 'p', trackId: 't', startTick: 0, durationTicks: 9600, notes: [] }],
};
const pitches: number[] = [];
const cancelled: number[] = [];
let currentTime = 0;
let stopCount = 0;
let tick!: () => void;
let finishPrefetch!: () => void;
const masterVolumes: number[] = [];
const trackVolumes: number[] = [];
Object.assign(window, { setInterval: (fn: () => void) => { tick = fn; return 1; } });
Object.assign(engine, {
  ensureRunning: async () => {}, getCurrentTime: () => currentTime,
  stopAll: () => { stopCount++; },
  prefetchSamplesForEvents: () => new Promise<void>(resolve => { finishPrefetch = resolve; }),
  updateMasterVolume: (value: number) => masterVolumes.push(value),
  updateTrackVolume: (_trackId: string, volume: number) => trackVolumes.push(volume),
  updateTrackPan() {}, updateTrackEffects() {},
  scheduleNote: (note: { midi: number }) => {
    pitches.push(note.midi);
    return () => cancelled.push(note.midi);
  },
});
setProject(project, true);
const start = controller.start(0, project);
await Promise.resolve();
const replacement = structuredClone(project);
replacement.masterVolume = 0.3;
replacement.midiParts[0].notes = [{ note: 65, startTick: 0, durationTicks: 120, velocity: 100 }];
setProject(replacement, true);
finishPrefetch();
await start;
assert.deepEqual(pitches, [65]);
assert.equal(masterVolumes.at(-1), 0.3);
const note = { note: 70, startTick: 720, durationTicks: 120, velocity: 100 };
updateTrack('t', { volume: 0.4 });
assert.equal(trackVolumes.at(-1), 0.4);
const mixUpdatesBeforeNote = trackVolumes.length;
addNoteToMidiPart('p', note, true); // Exactly on the exclusive window end.
addNoteToMidiPart('p', { ...note, note: 71, startTick: 960 }, true);
removeNoteFromMidiPart('p', 2, true);
await Promise.resolve();
currentTime = 0.575;
tick();
assert.deepEqual(pitches, [65, 70]);
assert.equal(trackVolumes.length, mixUpdatesBeforeNote, 'dispatching later notes does not reapply old fader values');
addNoteToMidiPart('p', { ...note, note: 72, startTick: 1920 }, true);
updateBpm(60);
await Promise.resolve();
currentTime = 2.1;
tick();
assert.ok(!pitches.includes(72));
currentTime = 3.6;
tick();
assert.ok(pitches.includes(72));
const unison = { ...note, note: 74, startTick: 1920 };
addNoteToMidiPart('p', unison, true);
addNoteToMidiPart('p', { ...unison }, true);
await Promise.resolve();
assert.equal(pitches.filter(p => p === 74).length, 2);
removeNoteFromMidiPart('p', 4, true);
await Promise.resolve();
assert.deepEqual(cancelled.filter(p => p === 74), [74]);
assert.ok(!cancelled.includes(65), 'editing future notes never cancels a past onset');
addNoteToMidiPart('p', { ...note, note: 76, startTick: 2880 }, true); // Old project has an onset at 6 seconds.
await Promise.resolve();
const stopsBeforeReplacement = stopCount;
const scheduledBeforeReplacement = pitches.length;
setProject({ ...replacement, tracks: [], midiParts: [] }, true);
assert.equal(stopCount, stopsBeforeReplacement + 1, 'replacement immediately stops the old voices');
await Promise.resolve();
currentTime = 5.8;
tick();
assert.equal(pitches.length, scheduledBeforeReplacement, 'empty project does not submit the old 6-second onset');
assert.equal(stopCount, stopsBeforeReplacement + 1, 'replacement stops the engine just once');
controller.stop();
console.log('PASS live tail edits, tempo change and project replacement during prefetch');

const band = structuredClone(project);
band.tracks.push({ ...band.tracks[0], id: 'other', mute: true });
band.midiParts = band.tracks.map((track, i) => ({
  id: `part-${i}`, trackId: track.id, startTick: 0, durationTicks: 4800,
  notes: [0, 480].map((startTick, j) => ({ note: 40 + i * 10 + j, velocity: 80, startTick, durationTicks: 1920 })),
}));
const gates = new Map<string, boolean>();
Object.assign(engine, { setTrackGate: (id: string, open: boolean) => gates.set(id, open) });
setProject(band, true);
pitches.length = 0;
cancelled.length = 0;
currentTime = 0;
const begin = controller.start(0, band);
await Promise.resolve();
finishPrefetch();
await begin;
assert.equal(gates.get('other'), false);
assert.deepEqual(pitches, [40, 41]);
const priorStops = stopCount;
const timer = tick;
currentTime = 0.2; // 40 is ringing; the two .5-second onsets are inside the lookahead.
updateTrack('other', { mute: false, solo: true });
await Promise.resolve();
assert.deepEqual([...gates.values()], [false, true]);
assert.deepEqual(cancelled, [41]);
assert.deepEqual(pitches, [40, 41, 51]);
updateTrack('other', { solo: false, mute: true });
await Promise.resolve();
assert.deepEqual([...gates.values()], [true, false]);
assert.deepEqual(cancelled, [41, 51]);
assert.deepEqual(pitches, [40, 41, 51, 41]); // No retrigger of ringing 40 or past 50.
assert.equal(stopCount, priorStops);
assert.equal(tick, timer);
controller.stop();
console.log('PASS track gates preserve ringing voices and reconcile future solo/mute onsets');
