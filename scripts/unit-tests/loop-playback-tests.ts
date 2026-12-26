import assert from 'node:assert/strict';
import '../../src/core/audio/playbackAudioEngine';
import { playbackController as controller } from '../../src/core/audio/PlaybackController';
import { locateInLoop } from '../../src/core/audio/playbackTimeline';
import { summarizeMidiExport } from '../../src/components/Toolbar/midiExportSummary';
import { moveRangeEdge, readSongRange, songRangeBars, spanOfParts } from '../../src/domain/songRange';
import { addNoteToMidiPart, getProject, removeNoteFromMidiPart, setProject, updateBpm } from '../../src/store/projectStore';
import { setSongRange } from '../../src/store/projectActions';
import type { Project } from '../../src/types/project';

type Voice = { midi: number; at: number; duration: number; cancelled: boolean };

let now = 0;
let tick = () => {};
let voices: Voice[] = [];
let clicks: Array<{ at: number; cancelled: boolean }> = [];
let releases: number[] = [];

Object.assign(globalThis, { window: { setInterval: (fn: () => void) => { tick = fn; return 1; }, clearInterval() {} } });

// 실제 메트로놈이 예약하는 시각을 기록하는 가짜 AudioContext
const node = () => ({
  connect() {}, disconnect() {},
  gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} },
});
const context = {
  get currentTime() { return now; },
  sampleRate: 1000,
  createBuffer: (_channels: number, length: number) => ({ duration: 0.05, getChannelData: () => new Float32Array(length) }),
  createGain: node,
  createBufferSource: () => {
    const click = { at: 0, cancelled: false };
    return {
      ...node(), buffer: null, onended: null,
      start(at: number) { click.at = at; clicks.push(click); },
      stop() { if (click.at > now) click.cancelled = true; },
    };
  },
};

Object.assign(controller.getEngine(), {
  ensureRunning: async () => {}, prefetchSamplesForEvents: async () => {},
  getCurrentTime: () => now, getContext: () => context, getMasterGain: node,
  stopAll() {}, dispose: async () => {}, hasActiveVoices: () => false,
  setTiming() {}, setTrackGate() {}, retainTracks() {}, disposeTrack() {},
  updateMasterVolume() {}, updateMasterPan() {}, updateMasterEffects() {},
  updateTrackVolume() {}, updateTrackPan() {}, updateTrackEffects() {},
  releaseAt: (at: number) => releases.push(at),
  scheduleNote: (note: { midi: number; startTime: number; duration: number; playbackTime: number; audioStartTime: number }) => {
    const late = Math.max(0, note.playbackTime - note.startTime);
    const voice = { midi: note.midi, at: note.audioStartTime + late, duration: note.duration - late, cancelled: false };
    voices.push(voice);
    return () => { voice.cancelled = true; };
  },
});

const note = (pitch: number, startTick: number, durationTicks: number) => ({ note: pitch, startTick, durationTicks, velocity: 100 });

// 120 BPM, 4/4: 1마디 = 1920 tick = 2초
function song(range: [number, number] | null, notes = [note(50, 960, 1920), note(60, 1920, 240), note(61, 3360, 960), note(62, 3840, 240)], bpm = 120): Project {
  return {
    version: 2,
    timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 60_000_000 / bpm }], timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
    bpm, timeSignature: [4, 4],
    tracks: [{ id: 't', name: 'Test', instrument: 'pad', mute: false, solo: false, mutedBySolo: false, pan: 0, volume: 1, effects: [] }],
    midiParts: [{ id: 'p', trackId: 't', startTick: 0, durationTicks: 19200, notes }],
    exportRangeMeasureStart: range?.[0] ?? null,
    exportRangeMeasureEnd: range?.[1] ?? null,
  } as unknown as Project;
}

const LEAD = 0.075;
const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const round = (value: number) => Math.round(value * 1e6) / 1e6;

async function play(project: Project, from: number, { loop = true, metronome = false } = {}) {
  controller.stop();
  now = 0; voices = []; clicks = []; releases = [];
  setProject(project, true);
  controller.setLoopEnabled(loop);
  controller.setMetronomeEnabled(metronome);
  await controller.start(from, getProject());
}

/** 스케줄러 타이머를 실제 간격(50ms)처럼 돌립니다 */
function runUntil(time: number) {
  while (now < time - 1e-9) {
    now = Math.min(time, now + 0.05);
    tick();
  }
}

/** 실제로 들리는 음: 취소되지 않고 `until` 전에 시작하는 것 */
function heard(until: number): Array<[number, number, number]> {
  return voices.filter(voice => !voice.cancelled && voice.at < until)
    .sort((a, b) => a.at - b.at || a.midi - b.midi)
    .map(voice => [voice.midi, round(voice.at), round(voice.duration)]);
}

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

await test('a range stays on its bars when tempo changes', () => {
  setProject(song(null), true);
  assert.equal(readSongRange(getProject()), null);
  setSongRange({ startTick: 1920, endTick: 5760 });
  updateBpm(90);
  assert.deepEqual(readSongRange(getProject()), { startTick: 1920, endTick: 5760 });
  assert.deepEqual(songRangeBars(getProject(), readSongRange(getProject())!), { first: 2, last: 3 });
  const reopened = JSON.parse(JSON.stringify(getProject())) as Project;
  setProject(reopened, true);
  assert.deepEqual(readSongRange(getProject()), { startTick: 1920, endTick: 5760 });
  setSongRange(null);
  assert.equal(readSongRange(getProject()), null);
});

await test('loading ignores locator seconds and the old automatic range', () => {
  setProject({ ...song([1, 9]), locatorStart: 2, locatorEnd: 18 } as Project, true);
  assert.equal(readSongRange(getProject()), null);
  assert.ok(!('locatorStart' in getProject()) && !('locatorEnd' in getProject()));
  setProject({ ...song([2, 4]), locatorStart: 1, locatorEnd: 3 } as Project, true);
  assert.deepEqual(readSongRange(getProject()), { startTick: 3840, endTick: 7680 });
  setProject(song([1, 9]), true);
  assert.deepEqual(readSongRange(getProject()), { startTick: 1920, endTick: 17280 }, 'a chosen range in a new file is kept');
  setProject(song([4, 4]), true);
  assert.equal(readSongRange(getProject()), null);
  setProject(song(null), true);
  assert.equal(readSongRange(getProject()), null, 'a new project does not keep the previous range');
});

await test('range helpers round to bars and keep the dragged ends apart', () => {
  const project = song(null);
  const part = { ...project.midiParts[0], startTick: 2400, durationTicks: 1920 };
  assert.deepEqual(spanOfParts(project, [part], false), { startTick: 1920, endTick: 5760 });
  assert.deepEqual(spanOfParts(project, [part], true), { startTick: 0, endTick: 5760 });
  assert.deepEqual(spanOfParts(project, [], true), { startTick: 0, endTick: 1920 });
  const options = { measureTicks: 1920, minTicks: 480, keepOtherEnd: true };
  const range = { startTick: 1920, endTick: 3840 };
  assert.deepEqual(moveRangeEdge(range, 'start', 9000, options), { startTick: 3360, endTick: 3840 });
  assert.deepEqual(moveRangeEdge(range, 'end', 0, options), { startTick: 1920, endTick: 2400 });
  assert.deepEqual(moveRangeEdge(null, 'start', 960, options), { startTick: 960, endTick: 2880 });
});

await test('the export summary counts the whole song or only the range', () => {
  const project = song([1, 2]);
  assert.deepEqual(summarizeMidiExport(project, null), { notes: 4, bars: { first: 1, last: 3 } });
  assert.deepEqual(summarizeMidiExport(project, readSongRange(project)), { notes: 3, bars: { first: 2, last: 2 } });
});

await test('unrolled time folds into the loop', () => {
  const loop = { start: 2, end: 4 };
  assert.deepEqual(locateInLoop(loop, 1), { pass: 0, time: 1 });
  assert.deepEqual(locateInLoop(loop, 4), { pass: 1, time: 2 });
  assert.deepEqual(locateInLoop(loop, 205.5), { pass: 101, time: 3.5 });
});

await test('120 passes keep every onset and click on the grid without drift', async () => {
  await play(song([1, 2]), 2, { metronome: true });
  const passes = 120;
  runUntil(LEAD + passes * 2);
  const expected: Array<[number, number, number]> = [];
  for (let pass = 0; pass < passes; pass++) {
    const start = LEAD + pass * 2;
    // 범위 앞에서 걸쳐 온 음은 처음 시작할 때만 이어서 들린다.
    if (pass === 0) expected.push([50, LEAD, 1]);
    expected.push([60, round(start), 0.25], [61, round(start + 1.5), 0.5]);
  }
  assert.deepEqual(heard(LEAD + passes * 2 - 1e-6), expected);
  const beats = clicks.filter(click => !click.cancelled && click.at < LEAD + passes * 2 - 1e-6).map(click => round(click.at));
  assert.deepEqual(beats, Array.from({ length: passes * 4 }, (_, i) => round(LEAD + i * 0.5)));
});

await test('a one beat loop shorter than the look-ahead repeats every pass', async () => {
  // 240 BPM의 한 박 = 0.25초
  await play(song([0, 0.25], [note(70, 0, 120), note(71, 480, 120)], 240), 0);
  runUntil(LEAD + 200 * 0.25);
  assert.deepEqual(heard(LEAD + 200 * 0.25 - 1e-6),
    Array.from({ length: 200 }, (_, pass) => [70, round(LEAD + pass * 0.25), 0.0625]));
});

await test('starting at or after the range end plays on', async () => {
  await play(song([0, 1]), 2);
  assert.equal(controller.getActiveLoop(), null);
  runUntil(3);
  assert.deepEqual(heard(3).map(voice => voice[0]), [50, 60, 61, 62]);
});

await test('notes edited during a loop apply from the next onset', async () => {
  await play(song([1, 2]), 2);
  runUntil(LEAD + 2.2);
  addNoteToMidiPart('p', note(65, 2400, 240), true);
  removeNoteFromMidiPart('p', 2, true); // 61
  await flush();
  runUntil(LEAD + 8);
  const onsets = heard(LEAD + 8 - 1e-6).map(([midi, at]) => [midi, round(at - LEAD)]);
  assert.deepEqual(onsets.filter(([, at]) => at >= 2), [
    [60, 2], [65, 2.5], [60, 4], [65, 4.5], [60, 6], [65, 6.5],
  ]);
});

await test('moving the range during a loop keeps the position and repeats the new range', async () => {
  await play(song([1, 2]), 2);
  runUntil(LEAD + 2.6); // 두 번째 회차의 곡 위치 2.6초
  setSongRange({ startTick: 1920, endTick: 5760 });
  await flush();
  runUntil(LEAD + 12);
  const onsets = heard(LEAD + 12 - 1e-6).map(([midi, at]) => [midi, round(at - LEAD)]);
  assert.deepEqual(onsets.filter(([, at]) => at > 2.6), [
    [61, 3.5], [62, 4], // 새 끝은 6초
    [60, 6], [61, 7.5], [62, 8], [60, 10], [61, 11.5],
  ]);
});

await test('changing the tempo during a loop keeps the bar position', async () => {
  await play(song([1, 2]), 2);
  runUntil(LEAD + 1); // 2마디의 절반
  updateBpm(60);
  await flush();
  runUntil(LEAD + 1 + 2 + 8);
  const changed = LEAD + 1;
  const onsets = heard(changed + 10 - 1e-6).filter(([, at]) => at > changed)
    .map(([midi, at]) => [midi, round(at - changed)]);
  // 60 BPM에서 1마디는 4초, 남은 절반은 2초
  assert.deepEqual(onsets, [[61, 1], [60, 2], [61, 5], [60, 6], [61, 9]]);
});

await test('turning the loop off continues linearly', async () => {
  await play(song([1, 2]), 2);
  runUntil(LEAD + 4.6); // 세 번째 회차의 곡 위치 2.6초
  controller.setLoopEnabled(false);
  await flush();
  assert.equal(controller.getActiveLoop(), null);
  runUntil(LEAD + 8);
  const onsets = heard(LEAD + 8).filter(([, at]) => at > LEAD + 4.6).map(([midi, at]) => [midi, round(at - LEAD)]);
  assert.deepEqual(onsets, [[61, 5.5], [62, 6]]);
});

await test('turning the loop on releases ringing voices at the range end', async () => {
  await play(song([1, 2]), 2, { loop: false });
  runUntil(LEAD + 1.6);
  controller.setLoopEnabled(true);
  await flush();
  assert.deepEqual(releases.map(round), [round(LEAD + 2)]);
  runUntil(LEAD + 4);
  const live = heard(LEAD + 4 - 1e-6);
  assert.equal(live.filter(([midi]) => midi === 62).length, 0, 'the note on the end tick does not sound');
  assert.equal(live.filter(([midi]) => midi === 60).length, 2);
});

controller.stop();
controller.setLoopEnabled(false);
console.log(`loop playback: ${passed} passed`);
