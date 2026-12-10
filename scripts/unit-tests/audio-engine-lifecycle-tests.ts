import assert from 'node:assert/strict';

// Load the app's engine singleton first, as the app does. Importing AudioEngine directly first
// hits the existing AudioEngine -> store -> audioPreload -> playbackAudioEngine import cycle.
import '../../src/core/audio/playbackAudioEngine';
import { AudioEngine } from '../../src/core/audio/AudioEngine';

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

const fakeParam = () => ({
  value: 1,
  setValueAtTime() {},
  linearRampToValueAtTime() {},
  cancelScheduledValues() {},
});

const fakeNode = () => ({ connect() {}, disconnect() {}, gain: fakeParam(), pan: fakeParam() });

type FakeSource = ReturnType<typeof fakeNode> & {
  buffer: unknown;
  playbackRate: ReturnType<typeof fakeParam>;
  onended: (() => void) | null;
  started: boolean;
  start(): void;
  stop(): void;
};

const SAMPLE_URL = 'test://piano/C4.flac';
const BUFFER = { duration: 2 };

type Harness = {
  engine: AudioEngine;
  sources: FakeSource[];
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
  const context = {
    currentTime: 0,
    createBufferSource(): FakeSource {
      const source: FakeSource = {
        ...fakeNode(),
        buffer: null,
        playbackRate: fakeParam(),
        onended: null,
        started: false,
        start() {
          this.started = true;
        },
        stop() {},
      };
      sources.push(source);
      return source;
    },
    createGain: fakeNode,
    createStereoPanner: fakeNode,
  };
  const pianoKeyMap = new Map<number, unknown>();
  for (let midi = 21; midi <= 108; midi += 1) {
    pianoKeyMap.set(midi, { sampleUrl: SAMPLE_URL, root: 60, type: 'piano' });
  }

  let pendingDecode: Deferred<unknown> | null = null;
  const internals = engine as unknown as Record<string, unknown>;
  internals.context = context;
  internals.masterGain = fakeNode();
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
    originalScheduleNote(note);
  };

  return {
    engine,
    sources,
    scheduleCalls: () => scheduleCount,
    nextDecode: () => {
      assert.ok(pendingDecode, 'expected a pending decode');
      return pendingDecode;
    },
  };
}

const startedCount = (sources: FakeSource[]) => sources.filter((source) => source.started).length;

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
  const internals = engine as unknown as { previewSources: Map<number, unknown> };
  assert.equal(internals.previewSources.has(60), false);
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
