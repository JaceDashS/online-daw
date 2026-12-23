import assert from 'node:assert/strict';
import {
  seekPlaybackClock, setPlaybackClockInterval, terminatePlaybackClockWorker,
} from '../../src/utils/playbackClock';
import {
  getPlaybackTime, setPlaybackRunning, setPlaybackTime, subscribePlaybackTime,
} from '../../src/utils/playbackTimeStore';

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: { data: { type: 'tick'; time: number } }) => void) | null = null;
  onerror: (() => void) | null = null;
  messages: Array<Record<string, unknown>> = [];
  terminated = false;
  constructor() { FakeWorker.instances.push(this); }
  postMessage(message: Record<string, unknown>) { this.messages.push(message); }
  terminate() { this.terminated = true; }
  tick(time: number) { this.onmessage?.({ data: { type: 'tick', time } }); }
}
let now = 1000;
Object.assign(globalThis, { Worker: FakeWorker, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true });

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
