/**
 * MIDI 입력·연주·녹음. 가짜 MIDI 장치와 가짜 오디오 시계를 씁니다.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseMidiMessage } from '../../src/core/midi-input/midiMessages';
import { MidiInput, type MidiAccessLike, type MidiInputEnvironment, type MidiPort } from '../../src/core/midi-input/midiInput';
import { LivePlayer, resolveLiveTrack, type LiveNoteRequest } from '../../src/core/midi-input/livePlayer';
import { MidiRecorder, heardAudioTime } from '../../src/core/recording/midiRecorder';
import { RecordingSession } from '../../src/core/recording/recordingSession';
import { mergePedals } from '../../src/core/recording/commitTake';
import { locateInLoop, type LoopSpan } from '../../src/core/audio/playbackTimeline';
import { playbackController } from '../../src/core/audio/PlaybackController';
import { buildPlaybackEvents } from '../../src/core/audio/buildPlaybackEvents';
import {
  getProject, redoMidiPart, redoMidiPartLevel, setProject, undoMidiPart, undoMidiPartLevel,
} from '../../src/store/projectStore';
import { subscribeToMidiPartChanges, type MidiPartChangeEvent } from '../../src/store/projectEvents';
import { getPartLevelHistory } from '../../src/store/history/partHistory';
import { addNoteToMidiPart } from '../../src/store/actions/noteActions';
import type { MidiPart, Project, Track } from '../../src/types/project';

// ---------------------------------------------------------------------------
// フェイク
// ---------------------------------------------------------------------------

function fakeDevice(id: string, name = id): MidiPort & { send(data: number[], timeStamp?: number): void } {
  return {
    id, name, state: 'connected', onmidimessage: null,
    send(data, timeStamp = 0) { this.onmidimessage?.({ data, timeStamp }); },
  };
}

function fakeEnvironment(ports: MidiPort[], { permission = 'prompt', refuse = false, saved = null as string | null } = {}) {
  const access: MidiAccessLike = { inputs: { forEach: callback => ports.forEach(callback) }, onstatechange: null };
  let requests = 0;
  let stored = saved;
  const environment: MidiInputEnvironment = {
    requestAccess: () => { requests++; return refuse ? Promise.reject(new Error('denied')) : Promise.resolve(access); },
    queryPermission: async () => permission,
    loadDevice: () => stored,
    saveDevice: id => { stored = id; },
  };
  return { environment, access, requests: () => requests, stored: () => stored };
}

const track = (overrides: Partial<Track> = {}): Track => ({
  id: 't', name: 'Keys', instrument: 'pad', mute: false, solo: false, mutedBySolo: false, pan: 0, volume: 1, effects: [], ...overrides,
});

// 120 BPM, 4/4, PPQN 480: 1초 = 960 tick, 1마디 = 1920 tick
function song(parts: MidiPart[] = [], tempoMap = [{ tick: 0, mpqn: 500_000 }]): Project {
  return {
    version: 2, tracks: [track()], midiParts: parts,
    timing: { ppqn: 480, tempoMap, timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
  } as unknown as Project;
}

const LATENCY = 0.04;

/** 곡의 0초가 오디오 시각 10초에 들리는 트랜스포트. `play`로 시각을 옮긴다. */
function rig({ quantize = false, loop = null as LoopSpan | null, pedals = [] as Array<{ channel: number; value: number }> } = {}) {
  let audio = 10;
  const overlays: Array<MidiPart | null> = [];
  const recorder = new MidiRecorder({
    clock: { now: () => audio * 1000, audioNow: () => audio, outputLatency: () => LATENCY },
    transport: {
      locateAudioTime: at => locateInLoop(loop, at - 10),
      getActiveLoop: () => loop,
      setRecordingOverlay: part => overlays.push(part),
    },
    isQuantizeEnabled: () => quantize,
    pedalsDown: () => pedals,
    unavailableReason: () => null,
  });
  const session = new RecordingSession(recorder);
  /** 들리는 곡 위치가 `seconds`일 때 사용자가 친다. 메시지는 지연만큼 뒤의 시각을 갖는다. */
  const play = (seconds: number, data: number[]) => {
    audio = 10 + seconds + LATENCY;
    recorder.handle(parseMidiMessage(data)!, audio * 1000, 'in');
  };
  const at = (seconds: number) => { audio = 10 + seconds + LATENCY; };
  const record = (from = 0) => { at(from); session.arm('t'); session.begin(from); };
  return { recorder, session, play, at, record, overlays };
}

const on = (note: number, velocity = 100) => [0x90, note, velocity];
const off = (note: number) => [0x80, note, 0];
const pedal = (value: number) => [0xb0, 64, value];
const notesOf = (part: MidiPart) => part.notes.map(note => [note.note, note.startTick, note.durationTicks]);

function changes(action: () => void): MidiPartChangeEvent[] {
  const events: MidiPartChangeEvent[] = [];
  const unsubscribe = subscribeToMidiPartChanges(event => events.push(event));
  action();
  unsubscribe();
  return events;
}

// ---------------------------------------------------------------------------
// 입력
// ---------------------------------------------------------------------------

test('parses note on, note off, velocity zero and sustain on every channel and ignores the rest', () => {
  assert.deepEqual(parseMidiMessage([0x95, 60, 90]), { type: 'noteOn', channel: 5, note: 60, velocity: 90 });
  assert.deepEqual(parseMidiMessage([0x90, 60, 0]), { type: 'noteOff', channel: 0, note: 60 });
  assert.deepEqual(parseMidiMessage([0x8f, 60, 64]), { type: 'noteOff', channel: 15, note: 60 });
  assert.deepEqual(parseMidiMessage([0xb2, 64, 127]), { type: 'sustain', channel: 2, value: 127 });
  for (const other of [[0xe0, 0, 64], [0xb0, 1, 64], [0xd0, 64, 0], [0xf8], []]) assert.equal(parseMidiMessage(other), null);
});

test('asks for permission only on connect, and reconnects silently when it was granted before', async () => {
  const first = fakeEnvironment([fakeDevice('a')]);
  const input = new MidiInput(first.environment);
  await input.autoConnect();
  assert.equal(first.requests(), 0);
  assert.equal(input.getState().status, 'idle');
  await input.connect();
  assert.equal(input.getState().status, 'connected');

  const granted = fakeEnvironment([fakeDevice('a')], { permission: 'granted' });
  const again = new MidiInput(granted.environment);
  await again.autoConnect();
  assert.equal(again.getState().status, 'connected');
});

test('reports a refused permission, no device and an unsupported browser', async () => {
  const refused = new MidiInput(fakeEnvironment([], { refuse: true }).environment);
  await refused.connect();
  assert.equal(refused.getState().status, 'denied');
  const empty = new MidiInput(fakeEnvironment([]).environment);
  await empty.connect();
  assert.equal(empty.getState().status, 'no-device');
  const safari = new MidiInput({ ...fakeEnvironment([]).environment, requestAccess: null });
  await safari.autoConnect();
  assert.equal(safari.getState().status, 'unsupported');
});

test('follows plug and unplug, listens to the chosen device only and remembers the choice', async () => {
  const a = fakeDevice('a');
  const b = fakeDevice('b');
  const ports = [a];
  const fake = fakeEnvironment(ports);
  const input = new MidiInput(fake.environment);
  const heard: string[] = [];
  let lost = 0;
  input.onMessage((_message, _stamp, id) => heard.push(id));
  input.onDeviceLost(() => lost++);
  await input.connect();
  ports.push(b);
  fake.access.onstatechange!({});
  a.send(on(60));
  b.send(on(60));
  assert.deepEqual(heard, ['a', 'b']);

  input.selectDevice('b');
  assert.equal(fake.stored(), 'b');
  assert.equal(lost, 1);
  a.send(on(60));
  assert.equal(heard.length, 2);

  ports.splice(ports.indexOf(b), 1);
  fake.access.onstatechange!({});
  assert.equal(input.getState().status, 'no-device');
  assert.equal(lost, 2);
  input.selectDevice(null);
  assert.equal(fake.stored(), null);
  assert.equal(input.getState().status, 'connected');
});

// ---------------------------------------------------------------------------
// 연주
// ---------------------------------------------------------------------------

function fakeEngine() {
  const played: Array<LiveNoteRequest & { released: number }> = [];
  return {
    played,
    engine: {
      playLiveNote(request: LiveNoteRequest) {
        const voice = { ...request, released: 0 };
        played.push(voice);
        return { release: () => { voice.released++; } };
      },
    },
  };
}

test('plays held keys, keeps them through the pedal and releases everything on demand', () => {
  const { engine, played } = fakeEngine();
  const player = new LivePlayer(engine);
  const send = (data: number[], target: Track | null = track()) => player.handle(parseMidiMessage(data)!, 'in', target, false);
  send(on(60, 90));
  assert.deepEqual([played[0].midi, played[0].velocity, played[0].trackId, played[0].instrument], [60, 90, 't', 'pad']);
  send(off(60));
  assert.equal(played[0].released, 1);

  send(pedal(127));
  send(on(62));
  send(off(62));
  assert.equal(played[1].released, 0);
  assert.deepEqual(player.pedalsDown(), [{ channel: 0, value: 127 }]);
  send(pedal(0));
  assert.equal(played[1].released, 1);

  send(on(64));
  send(on(65));
  player.releaseAll();
  assert.deepEqual([played[2].released, played[3].released], [1, 1]);
  send(off(64));
  assert.equal(played[2].released, 1);

  send(on(60), track({ mute: true }));
  send(on(60), null);
  assert.equal(played.length, 4);
});

test('plays the selected track and falls back to the first one', () => {
  const project = { ...song(), tracks: [track(), track({ id: 'second' })] };
  assert.equal(resolveLiveTrack(project, 'second')!.id, 'second');
  assert.equal(resolveLiveTrack(project, 'master')!.id, 't');
  assert.equal(resolveLiveTrack(project, null)!.id, 't');
  assert.equal(resolveLiveTrack({ ...project, tracks: [] }, 't'), null);
});

test('never plays an audio track and falls back to the first instrument track', () => {
  const voice = track({ id: 'voice', kind: 'audio', instrument: 'audio' });
  const project = { ...song(), tracks: [voice, track()] };
  assert.equal(resolveLiveTrack(project, null)!.id, 't');
  assert.equal(resolveLiveTrack(project, 'master')!.id, 't');
  assert.equal(resolveLiveTrack(project, 'voice')!.id, 'voice');
  assert.equal(resolveLiveTrack({ ...project, tracks: [voice] }, null), null);
  const played: LiveNoteRequest[] = [];
  const player = new LivePlayer({ playLiveNote: request => { played.push(request); return { release() {} }; } });
  player.handle({ type: 'noteOn', channel: 0, note: 60, velocity: 100 }, 'kb', voice, false);
  assert.equal(played.length, 0);
});

// ---------------------------------------------------------------------------
// 時刻の変換と録音
// ---------------------------------------------------------------------------

test('converts the message time stamp to the audio time that was heard', () => {
  const clock = { now: () => 5_000, audioNow: () => 20, outputLatency: () => 0.05 };
  assert.ok(Math.abs(heardAudioTime(clock, 4_900) - 19.85) < 1e-9);
  // 미래의 타임스탬프는 지금으로 본다.
  assert.ok(Math.abs(heardAudioTime(clock, 6_000) - 19.95) < 1e-9);
});

test('makes a part of whole bars, with the latency taken out, as one undo step and one change', () => {
  setProject(song(), true);
  const { session, play, record } = rig();
  record(2);
  play(2.5, on(60, 80));
  play(2.75, off(60));
  const events = changes(() => session.stop());
  assert.deepEqual(events.map(event => event.type), ['add']);
  const [part] = getProject().midiParts;
  assert.deepEqual([part.startTick, part.durationTicks], [1920, 1920]);
  assert.deepEqual(notesOf(part), [[60, 480, 240]]);
  assert.equal(part.notes[0].velocity, 80);
  assert.equal(getPartLevelHistory().undoStack.length, 1);
  undoMidiPartLevel();
  assert.equal(getProject().midiParts.length, 0);
  redoMidiPartLevel();
  assert.deepEqual(notesOf(getProject().midiParts[0]), [[60, 480, 240]]);
});

test('adds to the part under the record position, grows it and restores it on undo', () => {
  setProject(song([{ id: 'p', trackId: 't', startTick: 0, durationTicks: 1920, notes: [{ note: 48, startTick: 0, durationTicks: 480, velocity: 100 }] }]), true);
  const { session, play, record } = rig();
  record(1);
  play(1.5, on(60));
  play(2.5, off(60));
  const events = changes(() => session.stop());
  assert.deepEqual(events.map(event => event.type), ['update']);
  let part = getProject().midiParts[0];
  assert.deepEqual([part.startTick, part.durationTicks], [0, 3840]);
  assert.deepEqual(notesOf(part), [[48, 0, 480], [60, 1440, 960]]);
  // 피아노 롤에서 누른 실행 취소도 녹음을 먼저 되돌린다.
  undoMidiPart('p');
  part = getProject().midiParts[0];
  assert.deepEqual([part.durationTicks, notesOf(part)], [1920, [[48, 0, 480]]]);
  redoMidiPart('p');
  part = getProject().midiParts[0];
  assert.deepEqual([part.durationTicks, notesOf(part)], [3840, [[48, 0, 480], [60, 1440, 960]]]);
  // 녹음 뒤에 고친 노트가 있으면 그 편집을 먼저 되돌린다.
  addNoteToMidiPart('p', { note: 72, startTick: 0, durationTicks: 120, velocity: 100 });
  undoMidiPart('p');
  assert.deepEqual(notesOf(getProject().midiParts[0]), [[48, 0, 480], [60, 1440, 960]]);
});

test('changes nothing for a recording without notes', () => {
  setProject(song(), true);
  const { session, play, record } = rig();
  record(0);
  play(0.5, pedal(127));
  play(1, pedal(0));
  assert.deepEqual(changes(() => session.stop()), []);
  assert.equal(getProject().midiParts.length, 0);
  assert.equal(getPartLevelHistory().undoStack.length, 0);
});

test('follows a tempo change inside the recording', () => {
  // 1마디(2초)는 120 BPM, 그 뒤는 60 BPM
  setProject(song([], [{ tick: 0, mpqn: 500_000 }, { tick: 1920, mpqn: 1_000_000 }]), true);
  const { session, play, record } = rig();
  record(0);
  play(1.5, on(60));
  play(3, off(60));
  session.stop();
  assert.deepEqual(notesOf(getProject().midiParts[0]), [[60, 1440, 960]]);
});

test('snaps note starts to the beat and keeps lengths when quantize is on', () => {
  for (const [quantize, expected] of [[true, [[60, 960, 288], [62, 1440, 96]]], [false, [[60, 1056, 288], [62, 1392, 96]]]] as const) {
    setProject(song(), true);
    const { session, play, record } = rig({ quantize });
    record(0);
    play(1.1, on(60));
    play(1.4, off(60));
    play(1.45, on(62));
    play(1.55, off(62));
    session.stop();
    assert.deepEqual(notesOf(getProject().midiParts[0]), expected);
  }
});

test('counts a note played just before the start as the start and ignores earlier ones', () => {
  setProject(song(), true);
  const { session, play, record } = rig();
  record(2);
  play(1.5, on(50));
  play(1.6, off(50));
  play(1.9, on(60));
  play(2.4, off(60));
  session.stop();
  const [part] = getProject().midiParts;
  assert.deepEqual([part.startTick, notesOf(part)], [1920, [[60, 0, 384]]]);
});

test('gives a key still held at the end its end there', () => {
  setProject(song(), true);
  const { session, play, at, record } = rig();
  record(0);
  play(0.5, on(60));
  at(1.5);
  session.stop();
  assert.deepEqual(notesOf(getProject().midiParts[0]), [[60, 480, 960]]);
});

test('stores the pedal as CC64, closes it at the end and plays the note to it', () => {
  setProject(song(), true);
  const { session, play, at, record } = rig({ pedals: [{ channel: 0, value: 127 }] });
  record(0);
  play(0.25, on(60));
  play(0.5, off(60));
  play(1, pedal(0));
  play(1.5, pedal(100));
  at(2);
  session.stop();
  const [part] = getProject().midiParts;
  assert.deepEqual(part.controlChanges!.map(cc => [cc.tick, cc.value, cc.channel]),
    [[0, 127, 0], [960, 0, 0], [1440, 100, 0], [1920, 0, 0]]);
  assert.equal(part.notes[0].durationTicks, 240);
  assert.equal(buildPlaybackEvents(getProject())[0].duration, 0.75);
});

test('joins an overlapping pedal press with the one already in the part', () => {
  const existing = [{ tick: 0, controller: 64, value: 127, channel: 0 }, { tick: 500, controller: 64, value: 0, channel: 0 }];
  const merged = mergePedals(existing, [{ channel: 0, value: 127, startTick: 250, endTick: 750 }]);
  assert.deepEqual(merged.map(cc => [cc.tick, cc.value]), [[0, 127], [750, 0]]);
});

test('adds every loop pass to one part and cuts a held key and the pedal at the loop end', () => {
  setProject(song(), true);
  const { session, play, at, record, overlays } = rig({ loop: { start: 0, end: 2 } });
  record(0);
  play(0.5, on(60));
  play(0.75, off(60));
  play(1.5, pedal(127));
  play(1.75, on(62));
  // 두 번째 회차
  play(2.5, off(62));
  play(2.75, on(64));
  // 앞 회차의 음은 다시 들려준다.
  assert.deepEqual(overlays.at(-1)!.notes.map(note => note.note), [60, 62]);
  play(3, off(64));
  play(3.25, pedal(0));
  at(3.5);
  const events = changes(() => session.stop());
  assert.equal(events.length, 1);
  assert.equal(overlays.at(-1), null);
  const [part] = getProject().midiParts;
  assert.deepEqual([part.startTick, part.durationTicks], [0, 1920]);
  assert.deepEqual(notesOf(part), [[60, 480, 240], [62, 1680, 240], [64, 720, 240]]);
  assert.deepEqual(part.controlChanges!.map(cc => [cc.tick, cc.value]), [[0, 127], [1200, 0], [1440, 127], [1920, 0]]);
});

test('makes a note snapped to the loop end the first note of the next pass', () => {
  setProject(song(), true);
  const { session, play, record } = rig({ loop: { start: 0, end: 2 }, quantize: true });
  record(0);
  play(1.9, on(60));
  play(2.2, off(60));
  session.stop();
  assert.deepEqual(notesOf(getProject().midiParts[0]), [[60, 0, 288]]);
});

test('cuts a note snapped to the next pass at that pass end', () => {
  setProject(song(), true);
  const { session, play, record } = rig({ loop: { start: 0, end: 2 }, quantize: true });
  record(0);
  play(1.9, on(60));
  play(4.5, off(60));
  session.stop();
  assert.deepEqual(notesOf(getProject().midiParts[0]), [[60, 0, 1920]]);
});

test('discards without touching the project and drops a take whose track is gone', () => {
  setProject(song(), true);
  const first = rig();
  first.record(0);
  first.play(0.5, on(60));
  first.session.discard();
  assert.equal(first.session.getState(), 'idle');
  assert.equal(getProject().midiParts.length, 0);

  const second = rig();
  second.record(0);
  second.play(0.5, on(60));
  setProject({ ...song(), tracks: [] }, true);
  second.session.stop();
  assert.equal(getProject().midiParts.length, 0);
});

test('records nothing when stopped before the transport started', () => {
  setProject(song(), true);
  const { session, recorder } = rig();
  session.arm('t');
  session.stop();
  assert.equal(session.getState(), 'idle');
  assert.equal(recorder.getDraft(), null);
});

// ---------------------------------------------------------------------------
// トランスポート
// ---------------------------------------------------------------------------

test('counts in before the song moves and reports a halt while the position is still known', async () => {
  let now = 0;
  const clicks: number[] = [];
  Object.assign(globalThis, { window: { setInterval: () => 1, clearInterval() {} } });
  const node = () => ({ connect() {}, disconnect() {}, gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} } });
  const context = {
    get currentTime() { return now; },
    sampleRate: 1000,
    createBuffer: (_channels: number, length: number) => ({ duration: 0.05, getChannelData: () => new Float32Array(length) }),
    createGain: node,
    createBufferSource: () => ({ ...node(), buffer: null, onended: null, start: (at: number) => clicks.push(at), stop() {} }),
  };
  Object.assign(playbackController.getEngine(), {
    ensureRunning: async () => {}, prefetchSamplesForEvents: async () => {}, getCurrentTime: () => now,
    getContext: () => context, getMasterGain: node, stopAll() {}, setTiming() {}, setTrackGate() {}, retainTracks() {},
    disposeTrack() {}, updateMasterVolume() {}, updateMasterPan() {}, updateMasterEffects() {}, updateTrackVolume() {},
    updateTrackPan() {}, updateTrackEffects() {}, invalidatePendingSampleRetries() {}, scheduleNote: () => undefined,
  });
  setProject(song(), true);
  const anchor = await playbackController.start(4, getProject(), { beats: 4, beatSeconds: 0.5 });
  assert.deepEqual(clicks.map(at => Math.round(at * 1000)), [75, 575, 1075, 1575]);
  assert.equal(Math.round(anchor!.audioTime * 1000), 2075);
  now = 1;
  assert.equal(Math.round(playbackController.locateAudioTime(now)!.time * 1000), 2925);
  let seen: number | undefined;
  const unsubscribe = playbackController.subscribeHalt(() => { seen = playbackController.locateAudioTime(3.075)?.time; });
  playbackController.pause();
  unsubscribe();
  assert.ok(Math.abs(seen! - 5) < 1e-9);
  assert.equal(playbackController.locateAudioTime(now), null);
});
