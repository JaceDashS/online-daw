import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { parse } from 'node:path';

// Load the app's engine singleton first, as the app does. Importing AudioEngine directly first
// hits the existing AudioEngine -> store -> audioPreload -> playbackAudioEngine import cycle.
import '../../src/core/audio/playbackAudioEngine';
import { AudioEngine, DRUM_SAMPLE_MAP } from '../../src/core/audio/AudioEngine';
import type { NoteEvent } from '../../src/core/audio/buildPlaybackEvents';
import { INSTRUMENTS } from '../../src/core/audio/instruments';
import { toastStore } from '../../src/utils/toastStore';

// AudioEngine preview and sample-retry lifecycle, run against fake Web Audio nodes
// with decode promises the test resolves by hand.

type TestFn = () => Promise<void>;

const tests: Array<{ name: string; fn: TestFn }> = [];

function test(name: string, fn: TestFn): void {
  tests.push({ name, fn });
}

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
};

const fakeParam = () => {
  const points: [string, number, number][] = [];
  const targets: [number, number, number][] = [];
  return {
    value: 1, points, targets,
    setValueAtTime(value: number, time: number) { points.push(['set', value, time]); },
    linearRampToValueAtTime(value: number, time: number) { points.push(['ramp', value, time]); },
    setTargetAtTime(value: number, time: number, tau: number) { targets.push([value, time, tau]); },
    cancelScheduledValues() {},
  };
};

const fakeNode = () => ({ connect() {}, disconnect() {}, gain: fakeParam(), pan: fakeParam() });

type FakeSource = ReturnType<typeof fakeNode> & {
  detune: ReturnType<typeof fakeParam>;
  buffer: unknown;
  playbackRate: ReturnType<typeof fakeParam>;
  onended: (() => void) | null;
  started: boolean;
  stopTime: number;
  startArgs: number[];
  start(...args: number[]): void;
  stop(time?: number): void;
};

const fakeOscillator = () => ({
  ...fakeNode(),
  type: 'sine',
  frequency: fakeParam(),
  detune: fakeParam(),
  onended: null as (() => void) | null,
  startTime: -1,
  stopTime: -1,
  start(time: number) { this.startTime = time; },
  stop(time = 0) { this.stopTime = time; },
  setPeriodicWave() {},
});

const SAMPLE_URL = 'test://piano/C4.flac';
const BUFFER = { duration: 2 };

type Harness = {
  engine: AudioEngine;
  sources: FakeSource[];
  oscillators: ReturnType<typeof fakeOscillator>[];
  setTime: (time: number) => void;
  scheduleCalls: () => number;
  nextDecode: () => Deferred<unknown>;
};

/**
 * Builds an engine that is already "ready", with a fake context and a sample loader
 * whose decode promise the test controls.
 */
function createHarness(): Harness {
  const engine = new AudioEngine();
  const sources: FakeSource[] = [];
  const oscillators: ReturnType<typeof fakeOscillator>[] = [];
  const context = {
    currentTime: 0,
    createOscillator() {
      const oscillator = fakeOscillator();
      oscillators.push(oscillator);
      return oscillator;
    },
    createBiquadFilter: () => ({ ...fakeNode(), frequency: fakeParam(), Q: fakeParam() }),
    createBufferSource(): FakeSource {
      const source: FakeSource = {
        ...fakeNode(),
        buffer: null,
        playbackRate: fakeParam(),
        detune: { ...fakeParam(), value: 0 },
        onended: null,
        started: false,
        stopTime: -1,
        startArgs: [],
        start(...args: number[]) {
          this.started = true;
          this.startArgs = args;
        },
        stop(time = 0) { this.stopTime = time; },
      };
      sources.push(source);
      return source;
    },
    createGain: fakeNode,
    createStereoPanner: fakeNode,
    createPeriodicWave: () => ({}),
    createBuffer: () => ({ getChannelData: () => new Float32Array(8) }),
  };
  const pianoKeyMap = new Map<number, unknown>();
  for (let midi = 21; midi <= 108; midi += 1) {
    pianoKeyMap.set(midi, { sampleUrl: SAMPLE_URL, root: 60, type: 'piano' });
  }

  let pendingDecode: Deferred<unknown> | null = null;
  const internals = engine as unknown as Record<string, unknown>;
  internals.context = context;
  internals.masterGain = fakeNode();
  internals.getOrCreateTrackNodes = () => ({ gain: fakeNode(), panner: fakeNode() });
  internals.pianoKeyMap = pianoKeyMap;
  internals.drumSampleMap = new Map();
  internals.readyPromise = Promise.resolve();
  internals.ensureSampleLoaded = () => {
    pendingDecode = deferred<unknown>();
    return pendingDecode.promise;
  };

  let scheduleCount = 0;
  const originalScheduleNote = engine.scheduleNote.bind(engine);
  engine.scheduleNote = (note) => {
    scheduleCount += 1;
    return originalScheduleNote(note);
  };

  return {
    engine,
    sources,
    oscillators,
    setTime: (time) => { context.currentTime = time; },
    scheduleCalls: () => scheduleCount,
    nextDecode: () => {
      assert.ok(pendingDecode, 'expected a pending decode');
      return pendingDecode;
    },
  };
}

const startedCount = (sources: FakeSource[]) => sources.filter((source) => source.started).length;

test('a track created muted routes its post-FX gate to the meter and master', async () => {
  const engine = new AudioEngine();
  const makeNode = () => {
    const outputs: unknown[] = [];
    const targets: number[] = [];
    return {
      outputs, targets, pan: fakeParam(),
      gain: { ...fakeParam(), setTargetAtTime(value: number) { targets.push(value); } },
      connect(destination: unknown) { outputs.push(destination); }, disconnect() {},
    };
  };
  const bus = makeNode();
  Object.assign(engine, {
    context: { currentTime: 1, createGain: makeNode, createStereoPanner: makeNode,
      createChannelSplitter: makeNode, createAnalyser: makeNode },
    masterGain: makeNode(), masterEffectChain: { getInput: () => bus },
  });
  engine.setTrackGate('t', false);
  engine.updateTrackVolume('t', 0.7);
  type Node = ReturnType<typeof makeNode>;
  const { trackNodes } = engine as unknown as { trackNodes: Map<string, {
    gate: Node; splitter: Node; gain: Node; effectChain: { getOutput(): Node };
  }> };
  const nodes = trackNodes.get('t')!;
  assert.deepEqual(nodes.effectChain.getOutput().outputs, [nodes.gate]);
  assert.deepEqual(nodes.gate.outputs, [nodes.splitter, bus]);
  assert.equal(nodes.gate.gain.value, 0);
  engine.setTrackGate('t', true);
  engine.setTrackGate('t', true);
  assert.deepEqual(nodes.gate.targets, [1]);
  assert.equal(nodes.gain.gain.value, 0.7);
});

test('100 deleted track cycles release nodes effects voices and gates while preserving other tracks and previews', async () => {
  const { engine, oscillators, nextDecode } = createHarness();
  const nodes: Array<{ disconnects: number }> = [];
  const makeNode = () => {
    const node = { ...fakeNode(), disconnects: 0, disconnect() { this.disconnects++; } };
    nodes.push(node);
    return node;
  };
  const internals = engine as unknown as {
    getOrCreateTrackNodes?: unknown;
    context: Record<string, unknown>;
    trackNodes: Map<string, { effectChain: { dispose(): void } }>;
    activeVoices: Set<{ trackId?: string }>;
    gatedTracks: Set<string>;
    sampleBuffers: Map<string, unknown>;
    trackSampleRetries: Map<string, unknown>;
  };
  delete internals.getOrCreateTrackNodes;
  Object.assign(internals.context, { createGain: makeNode, createStereoPanner: makeNode,
    createAnalyser: makeNode, createChannelSplitter: makeNode });
  Object.assign(engine, { masterEffectChain: { getInput: makeNode } });
  internals.sampleBuffers.set(SAMPLE_URL, BUFFER);
  engine.updateTrackVolume('survivor', 0.6);
  const survivor = internals.trackNodes.get('survivor');
  engine.scheduleNote({ ...scheduledNote, instrument: 'lead', trackId: 'survivor' });
  const survivorStop = oscillators[0].stopTime;
  const preview = engine.previewNote(60);
  await flush();
  nextDecode().resolve(BUFFER);
  await preview;
  const baselineVoices = internals.activeVoices.size;
  for (let i = 0; i < 100; i++) {
    engine.setTrackGate('temporary', false);
    engine.updateTrackVolume('temporary', 0.8);
    const track = internals.trackNodes.get('temporary')!;
    const trackAudioNodes = track as unknown as Record<string, { disconnects: number }>;
    let disposed = 0;
    const dispose = track.effectChain.dispose.bind(track.effectChain);
    track.effectChain.dispose = () => { disposed++; dispose(); };
    engine.scheduleNote({ ...scheduledNote, instrument: 'pad', trackId: 'temporary' });
    const sources = oscillators.slice(-2);
    engine.disposeTrack('temporary');
    assert.equal(disposed, 1);
    assert.ok(['gain', 'gate', 'panner', 'leftAnalyser', 'rightAnalyser', 'splitter']
      .every(key => trackAudioNodes[key].disconnects > 0));
    assert.ok(sources.every(source => source.stopTime === 0));
    assert.equal(internals.trackNodes.size, 1);
    assert.equal(internals.gatedTracks.size, 0);
    assert.equal(internals.activeVoices.size, baselineVoices);
    assert.equal(internals.trackSampleRetries.size, 0);
  }
  assert.equal(internals.trackNodes.get('survivor'), survivor);
  assert.equal(oscillators[0].stopTime, survivorStop);
  assert.equal(internals.sampleBuffers.get(SAMPLE_URL), BUFFER);
  engine.retainTracks([]);
  assert.equal(internals.trackNodes.size, 0);
  assert.equal(internals.activeVoices.size, 1, 'preview survives empty project cleanup');
});

test('deleted track decode cannot recreate nodes after same ID reuse and unrelated retries survive', async () => {
  const { engine, nextDecode, sources } = createHarness();
  const internals = engine as unknown as {
    sampleBuffers: Map<string, unknown>; trackSampleRetries: Map<string, unknown>;
  };
  engine.scheduleNote(scheduledNote);
  const stale = nextDecode();
  engine.scheduleNote({ ...scheduledNote, trackId: 'other' });
  const other = nextDecode();
  engine.disposeTrack('track-1');
  engine.scheduleNote(scheduledNote); // Same ID, a new track lifetime.
  const replacement = nextDecode();
  internals.sampleBuffers.set(SAMPLE_URL, BUFFER);
  stale.resolve(BUFFER);
  await flush();
  assert.equal(sources.length, 0);
  other.resolve(BUFFER);
  replacement.resolve(BUFFER);
  await flush();
  assert.equal(sources.length, 2);
  assert.equal(internals.trackSampleRetries.size, 0);
});

test('master pan feeds both meters and destination, retaining its setting across context recreation', async () => {
  function node() {
    const outputs: unknown[] = [];
    const targets: number[] = [];
    return { outputs, targets, gain: fakeParam(), pan: { value: 0, setTargetAtTime(v: number) { targets.push(v); } },
      connect(to: unknown) { outputs.push(to); }, disconnect() { outputs.length = 0; } };
  }
  class Context {
    destination = node();
    currentTime = 1;
    createGain = node;
    createStereoPanner = node;
    createChannelSplitter = node;
    createAnalyser = node;
    close() { return Promise.resolve(); }
  }
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: Context } });
  try {
    const engine = new AudioEngine();
    Object.assign(engine, { loadDrumSampleMap: async () => new Map(), loadPianoKeyMap: async () => new Map() });
    const internals = engine as unknown as { context: Context; masterGain: ReturnType<typeof node>;
      masterPanner: ReturnType<typeof node>; masterSplitter: ReturnType<typeof node> };
    engine.updateMasterPan(-9);
    engine.updateMasterVolume(0.6);
    await engine.ensureReady();
    const first = internals.masterPanner;
    assert.equal(first.pan.value, -1);
    assert.equal(internals.masterGain.gain.value, 0.6);
    assert.deepEqual(internals.masterGain.outputs, [first]);
    assert.deepEqual(first.outputs, [internals.masterSplitter, internals.context.destination]);
    engine.updateMasterPan(9);
    engine.updateMasterVolume(0.4);
    engine.updateMasterVolume(0.4);
    engine.updateMasterVolume(Infinity);
    assert.deepEqual(first.targets, [1]);
    assert.deepEqual(internals.masterGain.gain.targets, [[0.4, 1, 0.01]]);
    await engine.dispose();
    assert.deepEqual(first.outputs, []);
    await engine.ensureReady();
    assert.equal(internals.masterPanner.pan.value, 1);
    assert.equal(internals.masterGain.gain.value, 0.4);
    await engine.dispose();
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('ensureReady during dispose waits for the close and prepares a new context', async () => {
  const closes: Deferred<void>[] = [];
  const contexts: Context[] = [];
  class Context {
    state = 'running';
    destination = fakeNode();
    currentTime = 0;
    createGain = fakeNode;
    createStereoPanner = fakeNode;
    createChannelSplitter = fakeNode;
    createAnalyser = fakeNode;
    constructor() { contexts.push(this); }
    close() {
      this.state = 'closed';
      const pending = deferred<void>();
      closes.push(pending);
      return pending.promise;
    }
  }
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: Context } });
  try {
    const engine = new AudioEngine();
    Object.assign(engine, { loadDrumSampleMap: async () => new Map(), loadPianoKeyMap: async () => new Map() });
    await engine.ensureReady();
    const disposal = engine.dispose();
    let ready = false;
    const next = engine.ensureReady().then(() => { ready = true; });
    await flush();
    assert.equal(ready, false, 'not ready while the old context is closing');
    closes[0].resolve();
    await disposal;
    await next;
    assert.equal(contexts.length, 2);
    assert.equal(engine.getContext(), contexts[1] as unknown as AudioContext);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('repeated preview of one pitch leaves a single voice that key-up releases', async () => {
  const { engine, sources, setTime } = createHarness();
  (engine as unknown as { ensureSampleLoaded(): Promise<unknown> }).ensureSampleLoaded = async () => BUFFER;
  for (let i = 0; i < 50; i += 1) {
    setTime(i * 0.002);
    await engine.previewNote(60);
  }
  // Late endings of the replaced voices must not drop the newest voice.
  for (const source of sources.slice(0, -1)) source.onended?.();
  setTime(0.2);
  engine.stopPreview(60);
  assert.equal(sources.length, 50);
  assert.ok(sources.slice(0, -1).every(source => source.stopTime <= 0.2), 'every replaced voice stops at once');
  assert.ok(sources.at(-1)!.stopTime <= 0.3, 'key-up releases the newest voice');
});

test('cold preview released before decode never starts a voice', async () => {
  const { engine, sources, nextDecode } = createHarness();
  const preview = engine.previewNote(60);
  await flush();
  engine.stopPreview(60);
  nextDecode().resolve(BUFFER);
  await preview;
  assert.equal(startedCount(sources), 0);
});

test('stopAll before decode cancels a pending preview', async () => {
  const { engine, sources, nextDecode } = createHarness();
  const preview = engine.previewNote(60);
  await flush();
  engine.stopAll();
  nextDecode().resolve(BUFFER);
  await preview;
  assert.equal(startedCount(sources), 0);
});

test('two cold presses and one release on the same pitch start nothing', async () => {
  const { engine, sources, nextDecode } = createHarness();
  const first = engine.previewNote(60);
  await flush();
  const firstDecode = nextDecode();
  const second = engine.previewNote(60);
  await flush();
  const secondDecode = nextDecode();
  engine.stopPreview(60);
  firstDecode.resolve(BUFFER);
  secondDecode.resolve(BUFFER);
  await Promise.all([first, second]);
  assert.equal(startedCount(sources), 0);
});

test('only the latest of two presses sounds when decode finishes before release', async () => {
  const { engine, sources, nextDecode } = createHarness();
  const first = engine.previewNote(60);
  await flush();
  const firstDecode = nextDecode();
  const second = engine.previewNote(60);
  await flush();
  const secondDecode = nextDecode();
  firstDecode.resolve(BUFFER);
  secondDecode.resolve(BUFFER);
  await Promise.all([first, second]);
  assert.equal(startedCount(sources), 1);
});

test('warm preview still starts and is released by key-up', async () => {
  const { engine, sources, nextDecode } = createHarness();
  const preview = engine.previewNote(60);
  await flush();
  nextDecode().resolve(BUFFER);
  await preview;
  assert.equal(startedCount(sources), 1);
  engine.stopPreview(60);
  const internals = engine as unknown as { previewVoices: Map<number, unknown> };
  assert.equal(internals.previewVoices.has(60), false);
});

const scheduledNote = {
  midi: 60,
  velocity: 100,
  startTime: 1,
  duration: 0.5,
  playbackTime: 0,
  audioStartTime: 1,
  trackId: 'track-1',
  trackVolume: 1,
  trackPan: 0,
  instrument: 'piano',
};

test('a pitch bend is scheduled on synth and sample detune and keeps the preset detune', async () => {
  const { engine, oscillators, sources } = createHarness();
  const bend = [{ offset: 0, cents: 0 }, { offset: 0.25, cents: -200 }];
  engine.scheduleNote({ ...scheduledNote, instrument: 'pad', bend });
  assert.deepEqual(oscillators.map(osc => osc.detune.points.map(point => point.slice(1))), [
    [[-7, 1], [-207, 1.25]], [[7, 1], [-193, 1.25]],
  ]);
  (engine as unknown as { sampleBuffers: Map<string, unknown> }).sampleBuffers.set(SAMPLE_URL, BUFFER);
  engine.scheduleNote({ ...scheduledNote, bend });
  assert.deepEqual(sources[0].detune.points.map(point => point.slice(1)), [[0, 1], [-200, 1.25]]);
});

test('track mixer targets survive duplicate changes, rapid reversals and notes with old mix values', async () => {
  const engine = new AudioEngine();
  const context = {
    currentTime: 0,
    createGain: fakeNode, createStereoPanner: fakeNode,
    createChannelSplitter: fakeNode, createAnalyser: fakeNode,
    createOscillator: fakeOscillator,
    createBiquadFilter: () => ({ ...fakeNode(), frequency: fakeParam(), Q: fakeParam() }),
  };
  Object.assign(engine, { context, masterGain: fakeNode(), masterEffectChain: { getInput: fakeNode } });
  const { trackNodes } = engine as unknown as {
    trackNodes: Map<string, { gain: ReturnType<typeof fakeNode>; panner: ReturnType<typeof fakeNode> }>;
  };
  const firstNote = { ...scheduledNote, instrument: 'pad', trackVolume: 0.8, trackPan: -0.4 };
  engine.scheduleNote(firstNote);
  const { gain, panner } = trackNodes.get(firstNote.trackId)!;
  assert.equal(gain.gain.value, 0.8);
  assert.equal(panner.pan.value, -0.4);
  context.currentTime = 0.1;
  engine.updateTrackVolume(firstNote.trackId, 0.5);
  engine.updateTrackVolume(firstNote.trackId, 0.5);
  context.currentTime = 0.2;
  engine.updateTrackVolume(firstNote.trackId, 0.8);
  engine.updateTrackPan(firstNote.trackId, 0.3);
  engine.updateTrackPan(firstNote.trackId, -0.4);
  engine.updateTrackPan(firstNote.trackId, NaN);
  engine.scheduleNote({ ...firstNote, trackVolume: 0.1, trackPan: 0.9 });
  assert.deepEqual(gain.gain.targets, [[0.5, 0.1, 0.01], [0.8, 0.2, 0.01]]);
  assert.deepEqual(panner.pan.targets, [[0.3, 0.2, 0.01], [-0.4, 0.2, 0.01]]);
  assert.equal(gain.gain.value, 0.8);
  assert.equal(panner.pan.value, -0.4);
});

test('GM percussion accents and the original kick alias reference bundled samples', async () => {
  const names = {
    36: 'AcousticBassDrum', 37: 'SideStick', 39: 'HandClap',
    41: 'LowTom', 43: 'LowTom', 45: 'MidTom',
    54: 'Tambourine', 56: 'Cowbell', 58: 'Vibraslap',
  };
  assert.equal(DRUM_SAMPLE_MAP[35], DRUM_SAMPLE_MAP[36]);
  for (const [key, expectedName] of Object.entries(names)) {
    const filename = DRUM_SAMPLE_MAP[Number(key)];
    assert.equal(parse(filename).name, expectedName);
    assert.ok(existsSync(`public/samples/drums/FreePatsGM-SFZ+FLAC-20221026/samples/Percussion/${filename}`));
  }
});

test('tom fills use the SFZ recording and tuning in previews and playback', async () => {
  const { engine, sources, nextDecode } = createHarness();
  const state = engine as unknown as { drumSampleMap: Map<number, unknown>; sampleBuffers: Map<string, unknown> };
  for (const [key, name, semitones] of [
    [41, 'LowTom', -2], [43, 'LowTom', 0], [45, 'MidTom', -2],
    [47, 'MidTom', 0], [48, 'HighTom', -2], [50, 'HighTom', 0],
  ] as const) {
    const sampleUrl = DRUM_SAMPLE_MAP[key];
    assert.equal(sampleUrl, `${name}.ogg`);
    state.drumSampleMap.set(key, { type: 'drum', midiNote: key, sampleUrl });
    state.sampleBuffers.set(sampleUrl, BUFFER);
    engine.scheduleNote({ ...scheduledNote, midi: key, instrument: 'drum' });
    assert.equal(sources.at(-1)?.playbackRate.value, 2 ** (semitones / 12));
    const preview = engine.previewNote(key, 100, 'drum');
    await flush();
    nextDecode().resolve(BUFFER);
    await preview;
    assert.equal(sources.at(-1)?.playbackRate.value, 2 ** (semitones / 12));
  }
});

test('every synth instrument bends each pitched oscillator and leaves its vibrato LFO alone', async () => {
  for (const { id, kind } of INSTRUMENTS) {
    if (kind !== 'synth') continue;
    const { engine, oscillators } = createHarness();
    engine.scheduleNote({ ...scheduledNote, instrument: id, bend: [{ offset: 0, cents: 200 }] });
    const audible = oscillators.filter(osc => osc.frequency.value >= 20);
    assert.ok(audible.length > 0, id);
    for (const osc of audible) assert.deepEqual(osc.detune.points.map(point => point[1]), [osc.detune.value + 200], id);
    for (const osc of oscillators.filter(item => !audible.includes(item))) assert.deepEqual(osc.detune.points, [], id);
    assert.ok(oscillators.every(osc => osc.stopTime > 0), id);
  }
});

test('releasing a held key of a new instrument ramps from a known gain on a separate stage', async () => {
  const { engine, setTime } = createHarness();
  const gains: ReturnType<typeof fakeNode>[] = [];
  Object.assign((engine as unknown as { context: object }).context, {
    createGain: () => { const node = fakeNode(); gains.push(node); return node; },
  });
  const voice = engine.playLiveNote({
    midi: 60, velocity: 100, instrument: 'electric-piano', trackId: 't', trackVolume: 1, trackPan: 0,
  });
  setTime(0.5);
  voice!.release();
  const released = gains.filter(node => node.gain.points.some(([, value, time]) => value === 1 && time === 0.5));
  assert.equal(released.length, 1);
  assert.deepEqual(released[0].gain.points, [['set', 1, 0.5], ['ramp', 0, 0.62]]);
});

test('every live and preview release ramps a separate gain from 1 exactly once', async () => {
  const { engine, setTime } = createHarness();
  const gains: ReturnType<typeof fakeNode>[] = [];
  Object.assign((engine as unknown as { context: object }).context, {
    createGain: () => { const node = fakeNode(); gains.push(node); return node; },
  });
  (engine as unknown as { sampleBuffers: Map<string, unknown> }).sampleBuffers.set(SAMPLE_URL, BUFFER);
  /** 릴리스 시각의 값 1에서 시작하는 게인만 고릅니다. */
  const releasedAt = (time: number) => gains.filter(node => node.gain.points[0]?.[2] === time && node.gain.points[0][1] === 1);
  for (const [index, instrument] of ['bass', 'pad', 'lead', 'piano'].entries()) {
    const at = index + 1;
    setTime(at - 0.5);
    const voice = engine.playLiveNote({ midi: 60, velocity: 100, instrument, trackId: 't', trackVolume: 1, trackPan: 0 })!;
    const preview = engine.previewNote(62, 100, instrument);
    await preview;
    setTime(at);
    voice.release();
    engine.stopPreview(62);
    setTime(at + 0.001);
    voice.release();
    engine.stopPreview(62);
    await engine.previewNote(62, 100, instrument);
    const released = releasedAt(at);
    assert.equal(released.length, 2, instrument);
    for (const node of released) assert.deepEqual(node.gain.points.map(([kind, value]) => [kind, value]),
      [['set', 1], ['ramp', 0]], instrument);
    assert.equal(releasedAt(at + 0.001).length, 0, instrument);
    engine.stopAll();
  }
});

test('an unknown instrument ID plays as piano, and the audio track ID stays silent', async () => {
  const { engine, sources, oscillators } = createHarness();
  (engine as unknown as { sampleBuffers: Map<string, unknown> }).sampleBuffers.set(SAMPLE_URL, BUFFER);
  const live = { midi: 60, velocity: 100, trackId: 't', trackVolume: 1, trackPan: 0 };
  engine.scheduleNote({ ...scheduledNote, instrument: 'future-instrument' });
  assert.ok(engine.playLiveNote({ ...live, instrument: 'future-instrument' }));
  assert.equal(startedCount(sources), 2);
  engine.scheduleNote({ ...scheduledNote, instrument: 'audio' });
  assert.equal(engine.playLiveNote({ ...live, instrument: 'audio' }), null);
  await engine.previewNote(60, 100, 'audio');
  assert.equal(startedCount(sources), 2);
  assert.equal(oscillators.length, 0);
});

test('unknown instrument previews piano', async () => {
  const { engine, sources, nextDecode } = createHarness();
  const preview = engine.previewNote(60, 100, 'legacy');
  await flush();
  nextDecode().resolve(BUFFER);
  await preview;
  assert.equal(startedCount(sources), 1);
  assert.equal(sources[0].buffer, BUFFER);
});

test('synth previews release all oscillators and stale endings cannot stop the next voice', async () => {
  const { engine, oscillators } = createHarness();
  await engine.previewNote(69, 127, 'bass');
  assert.deepEqual(oscillators.map(osc => [osc.type, osc.frequency.value, osc.detune.value]), [
    ['sawtooth', 440, 0], ['square', 440, -1200],
  ]);
  await engine.previewNote(69, 127, 'pad');
  assert.deepEqual(oscillators.slice(0, 2).map(osc => osc.stopTime), [0.01, 0.01]);
  oscillators[0].onended?.();
  oscillators[1].onended?.();
  engine.stopPreview(69);
  assert.deepEqual(oscillators.slice(2).map(osc => [osc.detune.value, osc.stopTime]), [[-7, 0.5], [7, 0.5]]);
  engine.stopAll();
  assert.deepEqual(oscillators.slice(2).map(osc => osc.stopTime), [0, 0]);
});

test('synth playback skips sample prefetch and plays only the remaining duration plus release', async () => {
  const { engine, oscillators } = createHarness();
  const sampleUrls: string[] = [];
  (engine as unknown as Record<string, unknown>).ensureSampleLoaded = (url: string) => { sampleUrls.push(url); };
  const presets = ['bass', 'pad', 'lead'];
  await engine.prefetchSamplesForEvents(presets.map(instrument => ({
    note: { note: 69 }, track: { instrument },
  } as NoteEvent)));
  engine.scheduleNote({ ...scheduledNote, instrument: 'lead', playbackTime: 1.25 });
  engine.scheduleNote({ ...scheduledNote, instrument: 'lead', playbackTime: 1.5 });
  assert.deepEqual(sampleUrls, []);
  assert.equal(oscillators.length, 1);
  assert.equal(oscillators[0].type, 'square');
  assert.equal(oscillators[0].startTime, 1.25);
  assert.equal(oscillators[0].stopTime, 1.5 + 0.12);
  engine.stopAll();
  assert.equal(oscillators[0].stopTime, 0);
});

test('a scheduled note retries once after its sample loads in time', async () => {
  const { engine, scheduleCalls, nextDecode } = createHarness();
  engine.scheduleNote(scheduledNote);
  // Keep the retry from creating real track nodes: the second scheduleNote finds a buffer.
  (engine as unknown as { sampleBuffers: Map<string, unknown> }).sampleBuffers.set(SAMPLE_URL, BUFFER);
  (engine as unknown as Record<string, unknown>).getOrCreateTrackNodes = () => null;
  nextDecode().resolve(BUFFER);
  await flush();
  assert.equal(scheduleCalls(), 2);
});

test('resumed samples use remaining duration and retry before their effective onset', async () => {
  const { engine, sources, setTime, nextDecode, scheduleCalls } = createHarness();
  setTime(5);
  engine.scheduleNote({ ...scheduledNote, startTime: 0, duration: 2, playbackTime: 1, audioStartTime: 4.075 });
  (engine as unknown as { sampleBuffers: Map<string, unknown> }).sampleBuffers.set(SAMPLE_URL, BUFFER);
  setTime(5.02);
  nextDecode().resolve(BUFFER);
  await flush();
  assert.equal(scheduleCalls(), 2, 'decode may finish after original onset but before resumed onset');
  assert.equal(sources.length, 1);
  assert.ok(Math.abs(sources[0].startArgs[0] - 5.075) < 1e-9);
  assert.equal(sources[0].startArgs[1], 1, 'skip the first second of the sample');
  assert.ok(Math.abs(sources[0].stopTime - 6.075) < 1e-9, 'only the remaining second sounds');

  const late = createHarness();
  late.setTime(5);
  late.engine.scheduleNote({ ...scheduledNote, startTime: 0, duration: 2, playbackTime: 1, audioStartTime: 4.075 });
  late.setTime(5.075);
  late.nextDecode().resolve(BUFFER);
  await flush();
  assert.equal(late.scheduleCalls(), 1, 'decode after effective onset is discarded');
});

test('removing a future voice cancels a deferred decode or all its oscillators', async () => {
  const { engine, nextDecode, scheduleCalls, oscillators } = createHarness();
  const cancelDecode = engine.scheduleNote(scheduledNote);
  assert.ok(cancelDecode);
  cancelDecode();
  nextDecode().resolve(BUFFER);
  await flush();
  assert.equal(scheduleCalls(), 1);
  const cancelSynth = engine.scheduleNote({ ...scheduledNote, instrument: 'pad' });
  assert.ok(cancelSynth);
  cancelSynth();
  assert.deepEqual(oscillators.map(osc => osc.stopTime), [0, 0]);
});

test('a schedule rebuild discards a pending sample retry', async () => {
  const { engine, scheduleCalls, nextDecode } = createHarness();
  engine.scheduleNote(scheduledNote);
  engine.invalidatePendingSampleRetries();
  nextDecode().resolve(BUFFER);
  await flush();
  assert.equal(scheduleCalls(), 1);
});

test('stopAll discards a pending sample retry', async () => {
  const { engine, scheduleCalls, nextDecode } = createHarness();
  engine.scheduleNote(scheduledNote);
  engine.stopAll();
  nextDecode().resolve(BUFFER);
  await flush();
  assert.equal(scheduleCalls(), 1);
});

test('transport interruption fades sounding groups once, bounds previews and cancels near-future starts', async () => {
  const { engine, sources, oscillators, setTime, nextDecode } = createHarness();
  const { activeVoices, sampleBuffers } = engine as unknown as {
    activeVoices: Set<{ interrupt: ReturnType<typeof fakeNode> }>;
    sampleBuffers: Map<string, unknown>;
  };
  sampleBuffers.set(SAMPLE_URL, BUFFER);
  engine.scheduleNote({ ...scheduledNote, audioStartTime: 0, duration: 0.1 });
  engine.scheduleNote({ ...scheduledNote, instrument: 'pad', audioStartTime: 0 });
  engine.scheduleNote({ ...scheduledNote, audioStartTime: 0.022 });
  const preview = engine.previewNote(60);
  await flush();
  nextDecode().resolve(BUFFER);
  await preview;
  const [sample, synth, future, previewVoice] = [...activeVoices];
  setTime(0.017);
  engine.stopPreview(60, 5);
  setTime(0.020);
  engine.stopAll();
  setTime(0.021);
  engine.stopAll();
  assert.deepEqual(sample.interrupt.gain.points, [['set', 1, 0.02], ['ramp', 0, 0.025]]);
  assert.deepEqual(synth.interrupt.gain.points, sample.interrupt.gain.points);
  assert.deepEqual(oscillators.map((source) => source.stopTime), [0.025, 0.025]);
  assert.deepEqual(future.interrupt.gain.points, []);
  assert.deepEqual(previewVoice.interrupt.gain.points, [['set', 1, 0.02], ['ramp', 0, 0.017 + 0.005]]);
  assert.deepEqual(sources.map((source) => source.stopTime), [0.025, 0.020, 0.017 + 0.005]);
  engine.scheduleNote({ ...scheduledNote, audioStartTime: 0.027 });
  oscillators[0].onended?.();
  assert.ok(activeVoices.has(synth));
  oscillators[1].onended?.();
  for (const source of sources.slice(0, 3)) source.onended?.();
  assert.equal(activeVoices.size, 1);
  assert.ok(sources[3].stopTime > 0.027);
});

test('a failed stop on an ended oscillator does not interrupt the remaining stop calls', async () => {
  const { engine, oscillators, setTime } = createHarness();
  engine.scheduleNote({ ...scheduledNote, instrument: 'pad', audioStartTime: 0 });
  engine.scheduleNote({ ...scheduledNote, instrument: 'lead', audioStartTime: 0.022 });
  const [ended, sounding, future] = oscillators;
  ended.stop(0.015);
  ended.stop = () => { throw new DOMException('Source already stopped', 'InvalidStateError'); };

  setTime(0.02);
  assert.doesNotThrow(() => engine.stopAll());
  assert.equal(sounding.stopTime, 0.025);
  assert.equal(future.stopTime, 0.02);
});

test('sample decode warnings are sticky and shared across engines, with retries and context ownership', async () => {
  type Decode = () => Promise<unknown>;
  const actualLoader = (engine: AudioEngine) => engine as unknown as {
    context: { state: string; decodeAudioData: Decode; close(): Promise<void> };
    ensureSampleLoaded(url: string): Promise<unknown>;
  };
  const engine = new AudioEngine();
  const playback = actualLoader(engine);
  const preview = actualLoader(new AudioEngine());
  const makeContext = (decodeAudioData: Decode) => ({
    state: 'running', decodeAudioData, close: async () => {},
  });
  const badDecode = async () => { throw new Error('bad sample'); };
  playback.context = makeContext(badDecode);
  preview.context = makeContext(badDecode);
  const oldFetch = globalThis.fetch;
  const oldError = console.error;
  const warnings = new Map<string, number | undefined>();
  const unsubscribe = toastStore.subscribe((toasts) => {
    for (const toast of toasts) {
      if (toast.type === 'warning') warnings.set(toast.id, toast.duration);
    }
  });
  console.error = () => {};
  globalThis.fetch = async (url) => {
    if (url === 'missing') return new Response(null, { status: 404 });
    if (url === 'network') throw new Error('offline');
    const response = new Response('sample');
    if (url === 'body') response.arrayBuffer = async () => { throw new Error('body read'); };
    return response;
  };
  try {
    for (const url of ['missing', 'network', 'body']) {
      assert.equal(await playback.ensureSampleLoaded(url), null);
    }
    const staleStarted = deferred<void>();
    const staleDecode = deferred<void>();
    playback.context = makeContext(async () => {
      staleStarted.resolve();
      await staleDecode.promise;
      return badDecode();
    });
    const stale = playback.ensureSampleLoaded('stale');
    await staleStarted.promise;
    await engine.dispose();
    const currentStarted = deferred<void>();
    const currentDecode = deferred<unknown>();
    let decodeCalls = 0;
    playback.context = makeContext(() => {
      decodeCalls++;
      currentStarted.resolve();
      return currentDecode.promise;
    });
    const current = playback.ensureSampleLoaded('stale');
    await currentStarted.promise;
    staleDecode.resolve();
    assert.equal(await stale, null);
    const duplicate = playback.ensureSampleLoaded('stale');
    currentDecode.resolve(BUFFER);
    assert.deepEqual(await Promise.all([current, duplicate, playback.ensureSampleLoaded('stale')]), [BUFFER, BUFFER, BUFFER]);
    assert.equal(decodeCalls, 1);
    assert.equal(warnings.size, 0);
    playback.context = makeContext(badDecode);
    assert.deepEqual(await Promise.all([
      playback.ensureSampleLoaded('first'),
      preview.ensureSampleLoaded('second'),
    ]), [null, null]);
    assert.deepEqual([...warnings.values()], [0]);
    toastStore.removeToast([...warnings.keys()][0]);
    await engine.dispose();
    playback.context = makeContext(badDecode);
    assert.equal(await playback.ensureSampleLoaded('first'), null);
    assert.equal(warnings.size, 1);
    playback.context = makeContext(async () => BUFFER);
    assert.equal(await playback.ensureSampleLoaded('first'), BUFFER);
    playback.context = makeContext(badDecode);
    assert.equal(await playback.ensureSampleLoaded('first'), BUFFER);
  } finally {
    unsubscribe();
    for (const id of warnings.keys()) toastStore.removeToast(id);
    globalThis.fetch = oldFetch;
    console.error = oldError;
  }
});

(async () => {
  let pass = 0;
  let fail = 0;
  for (const { name, fn } of tests) {
    try {
      await fn();
      pass += 1;
      console.log(`PASS ${name}`);
    } catch (error) {
      fail += 1;
      console.error(`FAIL ${name}`);
      console.error(`  ${(error as Error).message}`);
    }
  }
  console.log('='.repeat(60));
  console.log(`Total: ${tests.length}, Passed: ${pass}, Failed: ${fail}`);
  if (fail > 0) process.exit(1);
})();
