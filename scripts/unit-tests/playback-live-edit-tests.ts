import assert from 'node:assert/strict';
import '../../src/core/audio/playbackAudioEngine';
import { playbackController as controller } from '../../src/core/audio/PlaybackController';
import { getProject } from '../../src/store/projectStore';

// Exercise the public transport methods without a real-time clock or a browser.
Object.assign(globalThis, { window: { setInterval: () => 1, clearInterval() {} } });
const engine = controller.getEngine();
const submitted = new Set<number>([1.5]);
const metronome = {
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
