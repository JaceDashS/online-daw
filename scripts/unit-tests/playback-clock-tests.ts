import assert from 'node:assert/strict';
import {
  seekPlaybackClock, setPlaybackClockInterval, terminatePlaybackClockWorker,
} from '../../src/utils/playbackClock';
import {
  getPlaybackTime, setPlaybackRunning, setPlaybackTime, subscribePlaybackTime,
} from '../../src/utils/playbackTimeStore';

// 실제 Worker처럼 마지막으로 받은 명령의 번호를 돌려준다.
let lastCommandId: unknown = 0;
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: { data: { type: 'tick'; time: number; measuredAt: number; commandId: unknown } }) => void) | null = null;
  onerror: (() => void) | null = null;
  messages: Array<Record<string, unknown>> = [];
  terminated = false;
  constructor() { FakeWorker.instances.push(this); }
  postMessage(message: Record<string, unknown>) { this.messages.push(message); }
  terminate() { this.terminated = true; }
  tick(time: number) {
    const commandId = this.messages.findLast(message => 'commandId' in message)?.commandId ?? lastCommandId;
    lastCommandId = commandId;
    this.onmessage?.({ data: { type: 'tick', time, measuredAt: performance.now(), commandId } });
  }
}
let now = 1000;
Object.assign(globalThis, { Worker: FakeWorker, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
Object.defineProperty(globalThis, 'performance', { value: { timeOrigin: 0, now: () => now }, configurable: true });

const seen: number[] = [];
const unsubscribe = subscribePlaybackTime(time => seen.push(time));
setPlaybackClockInterval(21);
setPlaybackRunning(true);
now += 5;
FakeWorker.instances[0].tick(2);
setPlaybackRunning(false);
assert.equal(getPlaybackTime(), 2);

terminatePlaybackClockWorker();
assert.equal(FakeWorker.instances[0].terminated, true);
seekPlaybackClock(3);
const revived = FakeWorker.instances[1];
assert.deepEqual(revived.messages[0], { type: 'setInterval', intervalMs: 21 }, 'a new worker keeps the tick interval');
setPlaybackRunning(true);
now += 5;
revived.tick(7);
setPlaybackRunning(false);
assert.equal(getPlaybackTime(), 7, 'ticks still reach the time store after cleanup');
assert.equal(seen.at(-1), 7);
console.log('PASS playback clock survives worker cleanup');

// 同じミリ秒内の後方シーク
now += 5;
setPlaybackTime(5);
setPlaybackTime(0);
setPlaybackRunning(true);
assert.equal(getPlaybackTime(), 0, 'a deliberate seek wins over an earlier value in the same millisecond');
setPlaybackRunning(false);
unsubscribe();
console.log('PASS same-millisecond backward seek');

// 停止後に届く古い報告
const unsubscribeStopped = subscribePlaybackTime(() => {});
setPlaybackTime(1.5);
now += 5;
revived.tick(1.55);
revived.tick(0);
assert.equal(getPlaybackTime(), 1.5, 'clock reports do not move a position that is not running');
unsubscribeStopped();
console.log('PASS late clock reports are ignored while not running');

// ここから実際のWorkerコードをつないだ時計の検査
// 메인과 Worker는 `performance.now()`의 원점이 다르므로, 하나의 가상 시각에서 각자의 값을 만든다.
const MAIN_ORIGIN = 50_000;
const WORKER_ORIGIN = 50_600;
let shared = 100_000;
let origin = MAIN_ORIGIN;
Object.defineProperty(globalThis, 'performance', {
  value: { get timeOrigin() { return origin; }, now: () => shared - origin },
  configurable: true,
});

const toWorker: unknown[] = [];
const toMain: unknown[] = [];
const workerScope = {
  onmessage: null as ((event: { data: unknown }) => void) | null,
  postMessage: (message: unknown) => { toMain.push(message); },
};
let workerTimer: (() => void) | null = null;
let frameCallback: ((now: number) => void) | null = null;
class LinkedWorker {
  static current: LinkedWorker;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor() { LinkedWorker.current = this; }
  postMessage(message: unknown) { toWorker.push(message); }
  terminate() {}
}
Object.assign(globalThis, {
  self: workerScope,
  Worker: LinkedWorker,
  setInterval: (callback: () => void) => { workerTimer = callback; return 1; },
  clearInterval: () => { workerTimer = null; },
  requestAnimationFrame: (callback: (now: number) => void) => { frameCallback = callback; return 1; },
});
await import('../../src/workers/playbackClock.worker');
const { startPlaybackClock, pausePlaybackClock } = await import('../../src/utils/playbackClock');
const { setPlaybackLoop } = await import('../../src/utils/playbackTimeStore');
const { locateInLoop } = await import('../../src/core/audio/playbackTimeline');
terminatePlaybackClockWorker();

function inWorker(run: () => void): void {
  origin = WORKER_ORIGIN;
  run();
  origin = MAIN_ORIGIN;
}
const deliverCommands = () => inWorker(() => toWorker.splice(0).forEach(data => workerScope.onmessage?.({ data })));
const workerTicks = () => inWorker(() => workerTimer?.());
const deliverTicks = () => toMain.splice(0).forEach(data => LinkedWorker.current.onmessage?.({ data }));
function frame(timestamp = performance.now()): number {
  const callback = frameCallback;
  frameCallback = null;
  callback?.(timestamp);
  return getPlaybackTime();
}

type Loop = { start: number; end: number } | null;
function play(time: number, delaySeconds: number, loop: Loop = null): void {
  setPlaybackRunning(false);
  setPlaybackTime(time);
  setPlaybackLoop(loop);
  setPlaybackRunning(true);
  startPlaybackClock(time, delaySeconds, loop);
}

/**
 * 16ms 프레임을 진행하면서 표시 위치가 오디오 기준점을 따르고 뒤로 가지 않는지 확인한다.
 * `each`는 프레임 사이에 Worker와 메시지 전달을 흉내 낸다.
 */
function follow(
  options: { startedAt: number; time: number; delayMs: number; loop?: Loop; duration: number; label: string },
  each: (elapsed: number) => void,
): void {
  const { startedAt, time, delayMs, loop = null, duration, label } = options;
  let previous = getPlaybackTime();
  while (shared - startedAt < duration) {
    shared += 16;
    const elapsed = shared - startedAt;
    each(elapsed);
    const shown = frame();
    const expected = locateInLoop(loop, time + Math.max(0, elapsed - delayMs) / 1000).time;
    const wrapped = loop !== null && previous - shown > (loop.end - loop.start) / 2;
    assert.ok(shown >= previous - 0.001 || wrapped, `${label}: went back from ${previous} to ${shown} at ${elapsed} ms`);
    const error = Math.abs(shown - expected);
    const length = loop ? loop.end - loop.start : Infinity;
    assert.ok(Math.min(error, Math.abs(length - error)) < 0.06, `${label}: shows ${shown}, audio is at ${expected}, ${elapsed} ms`);
    previous = shown;
  }
}

const unsubscribeLinked = subscribePlaybackTime(() => {});
const loopSpan = { start: 1, end: 2 };

for (const [time, loop] of [[0, null], [1.5, loopSpan]] as const) {
  const suffix = loop ? ' with a loop' : '';
  let startedAt = shared;
  play(time, 0.075, loop);
  follow({ startedAt, time, delayMs: 75, loop, duration: 1600, label: `late start${suffix}` }, (elapsed) => {
    if (elapsed < 800) return;
    deliverCommands();
    workerTicks();
    deliverTicks();
  });
  console.log(`PASS the position follows the audio when the worker starts 800 ms late${suffix}`);

  startedAt = shared;
  play(time, 0.075, loop);
  deliverCommands();
  let delivered = 0;
  follow({ startedAt, time, delayMs: 75, loop, duration: 2400, label: `late ticks${suffix}` }, (elapsed) => {
    workerTicks();
    // 600ms 동안 쌓인 틱을 한꺼번에, 마지막 틱도 100ms 늦게 전달한다.
    if (elapsed - delivered < 600) return;
    delivered = elapsed;
    shared += 100;
    deliverTicks();
    shared -= 100;
  });
  toMain.length = 0;
  console.log(`PASS late and bursty ticks do not move the position back${suffix}`);

  play(time, 0, loop);
  deliverCommands();
  deliverTicks();
  assert.ok(frame(performance.now() - 100) >= time, `a frame stamped before the start shows no earlier position${suffix}`);
  console.log(`PASS a frame stamped before the start${suffix}`);
}

play(0, 0);
assert.equal(frame(performance.now() - 100), 0, 'the position never goes below zero');

// 音声の基準点がすでに過ぎた場合
let startedAt = shared;
play(3, -0.2);
follow({ startedAt, time: 3.2, delayMs: 0, duration: 320, label: 'anchor already passed' }, () => {
  deliverCommands();
  workerTicks();
  deliverTicks();
});
console.log('PASS the clock catches up with an anchor that has already passed');

// 前の命令の報告
toWorker.length = 0;
toMain.length = 0;
play(0, 0);
deliverCommands();
shared += 500;
setPlaybackRunning(false);
pausePlaybackClock(0.5);
shared += 2000;
startedAt = shared;
play(0.5, 0.075);
follow({ startedAt, time: 0.5, delayMs: 75, duration: 640, label: 'resume before the pause reply' }, (elapsed) => {
  if (elapsed < 320) return;
  deliverCommands();
  deliverTicks();
  workerTicks();
});
console.log('PASS replies to earlier commands do not move the position');
setPlaybackRunning(false);
unsubscribeLinked();
