import assert from 'node:assert/strict';
import { buildPlaybackEvents } from '../../src/core/audio/buildPlaybackEvents';
import { secondsToTicks, ticksToSeconds } from '../../src/domain/timing/timingConversions';
import { getCachedSecondsToTicks, getCachedTicksToSeconds, getCompiledTempoMap } from '../../src/domain/timing/timingCache';
import type { MidiPart, Project, TempoEvent, Track } from '../../src/types/project';

let seed = 32671;
function random(max: number) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return Math.floor((seed / 2 ** 32) * max);
}
const track: Track = { id: 't', name: 't', instrument: 'pad', volume: 1, pan: 0, effects: [], solo: false, mute: false, mutedBySolo: false };
const meter: [number, number] = [6, 8];
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
for (const ppqn of [96, 480, 960]) {
  for (const count of [0, 1, 2, 50, 300]) {
    const tempos = Array.from({ length: count }, () => ({ tick: random(64) * 8, mpqn: 220000 + random(500000) }));
    const compiled = getCompiledTempoMap(tempos, ppqn);
    const part: MidiPart = { id: 'p', trackId: 't', startTick: 40, durationTicks: 8000,
      notes: Array.from({ length: 200 }, () => ({
        startTick: 2 * random(3000), durationTicks: 1 + 2 * random(120), channel: random(3), note: 50 + random(20), velocity: 81,
      })),
      controlChanges: Array.from({ length: 40 }, () => ({ tick: 2 * random(3000), channel: random(3), controller: 64, value: random(2) * 127 })),
    };
    const project: Project = { version: 2, tracks: [track], midiParts: [part], timing: { ppqn, tempoMap: tempos, timeSigMap: [] } };
    const built = buildPlaybackEvents(project);
    const expected = part.notes.map(note => {
      const at = part.startTick + note.startTick;
      const legacy = ticksToSeconds(at, note.durationTicks, tempos, meter, ppqn);
      close(compiled.tickToSeconds(at), legacy.startTime);
      assert.equal(Math.round(compiled.secondsToTick(legacy.startTime)), at);
      const between = legacy.startTime + 0.000321;
      assert.equal(Math.round(compiled.secondsToTick(between)), secondsToTicks(between, 0, tempos, meter, ppqn).startTick);
      const cc = (part.controlChanges ?? []).filter(e => e.channel === note.channel).map(e => ({
        on: e.value >= 64, time: ticksToSeconds(part.startTick + e.tick, 0, tempos, meter, ppqn).startTime,
      })).sort((a, b) => a.time - b.time);
      const end = legacy.startTime + legacy.duration;
      const active = cc.filter(e => e.time <= end).at(-1)?.on;
      const actualEnd = active ? cc.find(e => e.time > end && !e.on)?.time ?? end : end;
      return { note, startTime: legacy.startTime, duration: actualEnd - legacy.startTime };
    }).sort((a, b) => a.startTime - b.startTime);
    assert.equal(built.length, expected.length);
    expected.forEach((e, i) => {
      assert.equal(built[i].note, e.note);
      close(built[i].startTime, e.startTime);
      close(built[i].duration, e.duration);
    });
  }
}

// The randomized spans above end between CC ticks. Exercise exact ties separately.
for (const { name, pedal, duration } of [
  { name: 'pedal-up at note-off', pedal: [[0, 127], [480, 0]], duration: 0.5 },
  { name: 'pedal-down at note-off', pedal: [[480, 127]], duration: 1 },
  { name: 'pedal-down then up at note-off', pedal: [[480, 127], [480, 0]], duration: 0.5 },
]) {
  const project: Project = {
    version: 2, tracks: [track], timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 500000 }], timeSigMap: [] },
    midiParts: [{
      id: 'pedal-test', trackId: track.id, startTick: 0, durationTicks: 960,
      notes: [{ startTick: 0, durationTicks: 480, note: 60, velocity: 80 }],
      controlChanges: [...pedal, [960, 0]].map(([tick, value]) => ({ tick, controller: 64, value })),
    }],
  };
  assert.deepEqual(buildPlaybackEvents(project).map(event => event.duration), [duration], name);
}

// Explicit exception: p0_21 in the 50k fixture ends exactly at the following part's pedal-down.
const tempos: TempoEvent[] = Array.from({ length: 51 }, (_, i) =>
  ({ tick: i * 7680, mpqn: i === 0 ? 500000 : 400000 + (i % 5) * 50000 }));
const p: Project = { version: 2, tracks: [track], timing: { ppqn: 480, tempoMap: tempos, timeSigMap: [] }, midiParts: [
  { id: 'p0_21', trackId: 't', startTick: 252000, durationTicks: 12000,
    notes: [{ startTick: 11940, durationTicks: 90, velocity: 80, note: 60 }] },
  { id: 'next', trackId: 't', startTick: 264000, durationTicks: 960, notes: [],
    controlChanges: [{ tick: 0, controller: 64, value: 127 }, { tick: 480, controller: 64, value: 0 }] },
] };
const old = ticksToSeconds(263940, 60, tempos, meter, 480);
assert.ok(old.startTime + old.duration < ticksToSeconds(264000, 0, tempos, meter, 480).startTime);
close(old.duration, 0.075);
close(buildPlaybackEvents(p)[0].duration, 0.675);
// The UI conversion entry points must stay bit-identical to the reference functions, negative inputs included.
for (const ppqn of [96, 480, 960]) {
  for (const count of [0, 1, 2, 50, 300]) {
    const tempos = Array.from({ length: count }, (_, i) => ({
      tick: i < 2 && count > 2 ? 0 : random(64) * 8 + (count % 2), mpqn: 220000 + random(500000),
    }));
    for (let i = 0; i < 2000; i++) {
      const tick = i < 40 ? i - 20 : random(2000) - 100;
      const length = random(700) - 50 + (i % 3) / 7;
      assert.deepEqual(
        getCachedTicksToSeconds(tick, length, tempos, meter, ppqn),
        ticksToSeconds(tick, length, tempos, meter, ppqn),
        `ticksToSeconds(${tick}, ${length}) ppqn=${ppqn} count=${count}`,
      );
      const time = i < 40 ? (i - 20) / 1000 : (random(40000) - 1000) / 997;
      const span = (random(9000) - 500) / 991;
      assert.deepEqual(
        getCachedSecondsToTicks(time, span, tempos, meter, ppqn),
        secondsToTicks(time, span, tempos, meter, ppqn),
        `secondsToTicks(${time}, ${span}) ppqn=${ppqn} count=${count}`,
      );
    }
  }
}

console.log('PASS compiled projections and randomized playback/CC64 parity; explicit tick-264000 boundary correction');
