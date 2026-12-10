import assert from 'node:assert/strict';
import { createPartTimeMapper } from '../../src/domain/timing/partTimeMapper';
import { ticksToSeconds } from '../../src/domain/timing/timingConversions';

const tempo = [{ tick: 0, mpqn: 500000 }, { tick: 960, mpqn: 1000000 }];
const map = createPartTimeMapper(tempo, [4, 4], 480, 720);
assert.equal(map.partStartSeconds, 0.75);
assert.equal(map.tickToLocal(960), 1.75);
const span = map.rangeToLocal(120, 480);
assert.deepEqual(span, { startTime: 0.125, duration: 0.875 });
assert.deepEqual(map.rangeToTicks(span.startTime, span.duration), { startTick: 120, durationTicks: 480 });
assert.equal(map.tickDelta(120, 0.375), 240);
const boundary = createPartTimeMapper(tempo, [6, 8], 960, 960);
assert.equal(boundary.tickToLocal(960), 1);
for (let tick = 0; tick < 1920; tick++) {
  assert.equal(map.localToTick(map.tickToLocal(tick)), tick);
  assert.equal(boundary.localToTick(boundary.tickToLocal(tick)), tick);
}
const fixedTempo = tempo.slice(0, 1);
const uniform = createPartTimeMapper(fixedTempo, [6, 8], 960, 120);
for (let tick = 0; tick < 1000; tick++) {
  assert.ok(Math.abs(uniform.tickToLocal(tick) - ticksToSeconds(tick, 0, fixedTempo, [6, 8], 960).startTime) < 1e-10);
}
console.log('PASS part-relative timing, anchored drag and endpoint inversion');

assert.deepEqual(map.beatsThrough(960).map(b => [b.index, b.localTime]), [[2, 0.25], [3, 1.25]]);
assert.equal(map.snapLocal(1.2), 1.25);
assert.equal(map.snapTick(map.localToTick(1.2)), 720);
assert.equal(map.beatDurationAt(0), 0.75, 'one beat crossing the tempo boundary');
assert.equal(boundary.snapTick(410), 480, '6/8 uses eighth-note beat ticks');
assert.equal(boundary.beatsThrough(480)[1].localTime, 0.5);
assert.equal(uniform.snapTick(200), 360, 'grid is anchored to project zero, not the part start');
console.log('PASS editor ruler, grid and snap share absolute beat ticks');
