import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { exportProjectToMidiFile, exportProjectToSmf } from '../../src/core/midi/MidiExporter';
import { importMidiFileToProject, parseSmfFromBinary } from '../../src/core/midi/MidiParser';
import { buildPlaybackEvents } from '../../src/core/audio/buildPlaybackEvents';
import { readSustainRanges, editSustainRanges } from '../../src/domain/sustainRanges';
import { planMidiMerge } from '../../src/core/midi/importPlan';
import { Metronome } from '../../src/core/audio/Metronome';
import { DelayEffect } from '../../src/core/effects/Delay';
import { moveSustainRange, resolveSustainDrawEndTime } from '../../src/hooks/useSustainPedal';
import { bpmToMpqn, measureToTicks, ticksToMeasure, ticksToSeconds } from '../../src/utils/midiTickUtils';
import { canOpenPartEditor, createPartDragResetState, getPartClickSelectionMode } from '../../src/components/EventDisplay/EventDisplayLogic';
import { calculateMarqueeSelectedPartIds, calculatePartDropPosition, calculatePartResizePreview, calculateSelectionRectangle, calculateSplitPreviewX, rebasePartNotesToStartTick } from '../../src/components/EventDisplay/EventDisplayCalculations';
import { countActiveBars, layoutMeter, TOTAL_BARS } from '../../src/components/Mixer/levelMeterBars';
import { getHoveredPartId, setHoveredPartId, subscribeHoveredPartId } from '../../src/store/partHoverStore';
import { findComponentColorViolations, findRawColors } from './color-token-tests';
import { clearTimingCache, getCachedTicksToSeconds } from '../../src/domain/timing/timingCache';
import { audioLevelStore } from '../../src/utils/audioLevelStore';
import { playbackController } from '../../src/core/audio/PlaybackController';
import { formatPlaybackTime, getMeasureNumberAtTime } from '../../src/components/Toolbar/TimelinePosition.utils';
import type { MidiNote, MidiPart, Project } from '../../src/types/project';

type TestFn = () => void | Promise<void>;

let testCount = 0;
let passCount = 0;
let failCount = 0;

function test(name: string, fn: TestFn) {
  testCount++;
  try {
    const result = fn();
    if (result && typeof (result as Promise<void>).then === 'function') {
      throw new Error('Async tests are not supported in this runner.');
    }
    passCount++;
    console.log(`✓ ${name}`);
  } catch (err) {
    failCount++;
    console.error(`✗ ${name}`);
    console.error(`  ${(err as Error).message}`);
  }
}

function approxEqual(actual: number, expected: number, tolerance = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `Expected ${actual} to be within ±${tolerance} of ${expected}`
  );
}

function absTicksFromDelta(events: Array<{ deltaTime: number }>): number[] {
  let tick = 0;
  return events.map((e) => {
    tick += e.deltaTime;
    return tick;
  });
}

function vlq(n: number): number[] {
  // Variable-length quantity encoding (7-bit groups, MSB=continuation)
  const bytes: number[] = [];
  let value = n >>> 0;
  bytes.push(value & 0x7f);
  value >>>= 7;
  while (value > 0) {
    bytes.unshift((value & 0x7f) | 0x80);
    value >>>= 7;
  }
  return bytes;
}

function u32be(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function u16be(n: number): number[] {
  return [(n >>> 8) & 0xff, n & 0xff];
}

function makeSmfBinary(opts: { format: 0 | 1 | 2; tracks: number; timeDivision: number; trackData: Uint8Array[] }): Uint8Array {
  const { format, tracks, timeDivision, trackData } = opts;
  assert.equal(trackData.length, tracks, 'trackData length must match tracks');

  const chunks: number[] = [];

  // MThd
  chunks.push(0x4d, 0x54, 0x68, 0x64);
  chunks.push(...u32be(6));
  chunks.push(...u16be(format));
  chunks.push(...u16be(tracks));
  chunks.push(...u16be(timeDivision));

  // MTrk*
  for (const td of trackData) {
    chunks.push(0x4d, 0x54, 0x72, 0x6b);
    chunks.push(...u32be(td.length));
    chunks.push(...Array.from(td));
  }

  return new Uint8Array(chunks);
}

console.log('Unit tests (runtime-importing src/*)\n');
console.log('='.repeat(60));

test('getPartClickSelectionMode ignores clicks only after actual movement', () => {
  assert.equal(getPartClickSelectionMode({
    hasDraggedPart: true,
    isDraggingPart: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
  }), 'ignore');
  assert.equal(getPartClickSelectionMode({
    hasDraggedPart: false,
    isDraggingPart: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
  }), 'replace');
  assert.equal(getPartClickSelectionMode({
    hasDraggedPart: false,
    isDraggingPart: true,
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
  }), 'toggle');
});

test('getPartClickSelectionMode toggles selection with modifier keys', () => {
  const baseParams = {
    hasDraggedPart: false,
    isDraggingPart: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
  };

  assert.equal(getPartClickSelectionMode({ ...baseParams, ctrlKey: true }), 'toggle');
  assert.equal(getPartClickSelectionMode({ ...baseParams, metaKey: true }), 'toggle');
  assert.equal(getPartClickSelectionMode({ ...baseParams, shiftKey: true }), 'toggle');
  assert.equal(getPartClickSelectionMode(baseParams), 'replace');
});

test('canOpenPartEditor rejects active cursor and drag states', () => {
  assert.equal(canOpenPartEditor({
    hasActiveCursorMode: false,
    hasDraggedPart: false,
    isDraggingPart: false,
  }), true);
  assert.equal(canOpenPartEditor({
    hasActiveCursorMode: true,
    hasDraggedPart: false,
    isDraggingPart: false,
  }), false);
  assert.equal(canOpenPartEditor({
    hasActiveCursorMode: false,
    hasDraggedPart: true,
    isDraggingPart: false,
  }), false);
  assert.equal(canOpenPartEditor({
    hasActiveCursorMode: false,
    hasDraggedPart: false,
    isDraggingPart: true,
  }), false);
});

test('createPartDragResetState returns complete fresh defaults', () => {
  const firstResetState = createPartDragResetState();
  const secondResetState = createPartDragResetState();

  assert.deepEqual(firstResetState, {
    draggedPartId: null,
    draggedPartsInfo: [],
    partDragStart: null,
    partDragOffset: { x: 0, y: 0 },
    hasDraggedPart: false,
    isTrackMovingMode: false,
    isCtrlPressedDuringDrag: false,
  });
  assert.notEqual(firstResetState.draggedPartsInfo, secondResetState.draggedPartsInfo);
  assert.notEqual(firstResetState.partDragOffset, secondResetState.partDragOffset);
});

test('calculateSelectionRectangle normalizes every drag direction', () => {
  const expectedRectangle = { left: 10, right: 30, top: 20, bottom: 50 };
  const dragPoints = [
    [{ x: 10, y: 20 }, { x: 30, y: 50 }],
    [{ x: 30, y: 20 }, { x: 10, y: 50 }],
    [{ x: 10, y: 50 }, { x: 30, y: 20 }],
    [{ x: 30, y: 50 }, { x: 10, y: 20 }],
  ] as const;

  dragPoints.forEach(([start, end]) => {
    assert.deepEqual(calculateSelectionRectangle(start, end), expectedRectangle);
  });
});

test('calculateMarqueeSelectedPartIds finds parts intersecting selected tracks and time', () => {
  const selectedPartIds = calculateMarqueeSelectedPartIds({
    selectionRectangle: { left: 75, right: 125, top: 20, bottom: 90 },
    tracks: [{ id: 'track-1' }, { id: 'track-2' }, { id: 'track-3' }],
    midiParts: [
      { id: 'part-1', trackId: 'track-1', startTick: 480, durationTicks: 480, notes: [] },
      { id: 'part-2', trackId: 'track-1', startTick: 1440, durationTicks: 480, notes: [] },
      { id: 'part-3', trackId: 'track-2', startTick: 960, durationTicks: 480, notes: [] },
      { id: 'part-4', trackId: 'track-3', startTick: 960, durationTicks: 480, notes: [] },
    ],
    trackHeights: new Map([
      ['track-1', 70],
      ['track-2', 70],
      ['track-3', 70],
    ]),
    tempoMap: [{ tick: 0, mpqn: bpmToMpqn(120) }],
    timeSignature: [4, 4],
    ppqn: 480,
    pixelsPerSecond: 100,
  });

  assert.deepEqual(Array.from(selectedPartIds), ['part-1', 'part-3']);
});

test('calculateMarqueeSelectedPartIds includes touching part and track boundaries', () => {
  const selectedPartIds = calculateMarqueeSelectedPartIds({
    selectionRectangle: { left: 100, right: 100, top: 70, bottom: 70 },
    tracks: [{ id: 'track-1' }, { id: 'track-2' }],
    midiParts: [
      { id: 'part-1', trackId: 'track-1', startTick: 480, durationTicks: 480, notes: [] },
      { id: 'part-2', trackId: 'track-2', startTick: 960, durationTicks: 480, notes: [] },
    ],
    trackHeights: new Map([
      ['track-1', 70],
      ['track-2', 70],
    ]),
    tempoMap: [{ tick: 0, mpqn: bpmToMpqn(120) }],
    timeSignature: [4, 4],
    ppqn: 480,
    pixelsPerSecond: 100,
  });

  assert.deepEqual(Array.from(selectedPartIds), ['part-1', 'part-2']);
});

const baseResizePreviewParams = {
  resizeSide: 'right' as const,
  resizeStart: { x: 0, originalStartTick: 480, originalDurationTicks: 960 },
  mouseX: 110,
  timelineStartTime: 0,
  pixelsPerSecond: 100,
  tempoMap: [{ tick: 0, mpqn: bpmToMpqn(120) }],
  timeSignature: [4, 4] as [number, number],
  ppqn: 480,
  isQuantizeEnabled: false,
  minDurationTicks: 1,
};

test('calculatePartResizePreview resizes the right edge and enforces minimum duration', () => {
  assert.deepEqual(calculatePartResizePreview(baseResizePreviewParams), {
    startTick: 480,
    durationTicks: 576,
  });
  assert.deepEqual(calculatePartResizePreview({
    ...baseResizePreviewParams,
    mouseX: 0,
  }), {
    startTick: 480,
    durationTicks: 1,
  });
});

test('calculatePartResizePreview resizes the left edge and rejects inverted ranges', () => {
  assert.deepEqual(calculatePartResizePreview({
    ...baseResizePreviewParams,
    resizeSide: 'left',
  }), {
    startTick: 1056,
    durationTicks: 384,
  });
  assert.equal(calculatePartResizePreview({
    ...baseResizePreviewParams,
    resizeSide: 'left',
    mouseX: 160,
  }), null);
});

test('calculatePartResizePreview quantizes both resize edges to beats', () => {
  assert.deepEqual(calculatePartResizePreview({
    ...baseResizePreviewParams,
    isQuantizeEnabled: true,
  }), {
    startTick: 480,
    durationTicks: 480,
  });
  assert.deepEqual(calculatePartResizePreview({
    ...baseResizePreviewParams,
    resizeSide: 'left',
    isQuantizeEnabled: true,
  }), {
    startTick: 960,
    durationTicks: 480,
  });
});

const splitPreviewPart: MidiPart = {
  id: 'part-1',
  trackId: 'track-1',
  startTick: 480,
  durationTicks: 960,
  notes: [],
};

const baseSplitPreviewParams = {
  mouseX: 113,
  part: splitPreviewPart,
  pixelsPerSecond: 100,
  timeSignature: [4, 4] as [number, number],
  ppqn: 480,
  tempoMap: [{ tick: 0, mpqn: bpmToMpqn(120) }],
  isQuantizeEnabled: false,
  bpm: 120,
};

test('calculateSplitPreviewX returns mouse positions within part boundaries', () => {
  assert.equal(calculateSplitPreviewX(baseSplitPreviewParams), 113);
  assert.equal(calculateSplitPreviewX({ ...baseSplitPreviewParams, mouseX: 50 }), 50);
  assert.equal(calculateSplitPreviewX({ ...baseSplitPreviewParams, mouseX: 150 }), 150);
});

test('calculateSplitPreviewX rejects mouse positions outside part boundaries', () => {
  assert.equal(calculateSplitPreviewX({ ...baseSplitPreviewParams, mouseX: 49 }), null);
  assert.equal(calculateSplitPreviewX({ ...baseSplitPreviewParams, mouseX: 151 }), null);
});

test('calculateSplitPreviewX snaps preview positions to beats when quantize is enabled', () => {
  assert.equal(calculateSplitPreviewX({
    ...baseSplitPreviewParams,
    isQuantizeEnabled: true,
  }), 100);
});

test('rebasePartNotesToStartTick preserves absolute note positions and fields', () => {
  const notes: MidiNote[] = [
    { note: 60, velocity: 100, channel: 2, releaseVelocity: 32, startTick: 0, durationTicks: 120 },
    { note: 64, velocity: 90, startTick: 480, durationTicks: 240 },
  ];
  const rebasedNotes = rebasePartNotesToStartTick(notes, 480, 720);

  assert.deepEqual(rebasedNotes, [
    { note: 60, velocity: 100, channel: 2, releaseVelocity: 32, startTick: -240, durationTicks: 120 },
    { note: 64, velocity: 90, startTick: 240, durationTicks: 240 },
  ]);
  rebasedNotes.forEach((note, index) => {
    assert.equal(720 + note.startTick, 480 + notes[index].startTick);
  });
});

test('rebasePartNotesToStartTick shifts notes when the part starts earlier', () => {
  const notes: MidiNote[] = [
    { note: 60, velocity: 100, startTick: 120, durationTicks: 240 },
  ];

  assert.deepEqual(rebasePartNotesToStartTick(notes, 480, 240), [
    { note: 60, velocity: 100, startTick: 360, durationTicks: 240 },
  ]);
});

test('rebasePartNotesToStartTick defaults missing legacy tick fields to zero', () => {
  const legacyNotes = [{ note: 60, velocity: 100 }] as MidiNote[];

  assert.deepEqual(rebasePartNotesToStartTick(legacyNotes, 480, 720), [
    { note: 60, velocity: 100, startTick: -240, durationTicks: 0 },
  ]);
});

const baseDropPositionParams = {
  partDragStart: { x: 0, y: 20, partStartTick: 480, partTrackId: 'track-1', clickOffsetX: 0 },
  partDragOffset: { x: 50, y: 0 },
  draggedPartsInfo: [
    { partId: 'part-1', originalStartTick: 480, originalTrackId: 'track-1' },
    { partId: 'part-2', originalStartTick: 960, originalTrackId: 'track-2' },
  ],
  pixelsPerSecond: 100,
  tracks: [{ id: 'track-1' }, { id: 'track-2' }, { id: 'track-3' }],
  trackHeights: new Map([
    ['track-1', 70],
    ['track-2', 70],
    ['track-3', 70],
  ]),
  isTrackMovingMode: false,
  isQuantizeEnabled: false,
  bpm: 120,
  timeSignature: [4, 4] as [number, number],
  ppqn: 480,
};

test('calculatePartDropPosition applies horizontal tick offsets to every dragged part', () => {
  assert.deepEqual(calculatePartDropPosition(baseDropPositionParams), {
    baseTickDelta: 480,
    trackIndexDelta: 0,
    baseNewTrackId: 'track-1',
    partDropPositions: [
      { partId: 'part-1', newStartTick: 960, newTrackId: 'track-1' },
      { partId: 'part-2', newStartTick: 1440, newTrackId: 'track-2' },
    ],
  });
});

test('calculatePartDropPosition clamps the base part at tick zero', () => {
  const result = calculatePartDropPosition({
    ...baseDropPositionParams,
    partDragOffset: { x: -100, y: 0 },
  });

  assert.equal(result.baseTickDelta, -480);
  assert.deepEqual(result.partDropPositions.map((position) => position.newStartTick), [0, 480]);
});

test('calculatePartDropPosition converts drag distance with quarter-note ticks in 6/8', () => {
  // 50px at 100px/s = 0.5s = one quarter note at 120 BPM = 480 ticks, regardless of the meter.
  const result = calculatePartDropPosition({
    ...baseDropPositionParams,
    timeSignature: [6, 8],
  });

  assert.equal(result.baseTickDelta, 480);
});

for (const isQuantizeEnabled of [false, true]) {
  for (const earliestStartTick of [0, 120]) {
    test(`calculatePartDropPosition clamps the whole group from a later anchor (quantize=${isQuantizeEnabled}, earliest=${earliestStartTick})`, () => {
      const result = calculatePartDropPosition({
        ...baseDropPositionParams,
        partDragStart: { ...baseDropPositionParams.partDragStart, partStartTick: 960 },
        partDragOffset: { x: -50, y: 0 },
        draggedPartsInfo: [
          { partId: 'later', originalStartTick: 960, originalTrackId: 'track-1' },
          { partId: 'earlier', originalStartTick: earliestStartTick, originalTrackId: 'track-2' },
        ],
        isQuantizeEnabled,
      });

      assert.equal(result.baseTickDelta, 0 - earliestStartTick);
      assert.deepEqual(result.partDropPositions.map(part => part.newStartTick), [960 - earliestStartTick, 0]);
      assert.equal(result.partDropPositions[0].newStartTick - result.partDropPositions[1].newStartTick,
        960 - earliestStartTick);
    });
  }
}

test('Metronome beats follow the time signature denominator (6/8 @120 BPM)', () => {
  const metronome = new Metronome();
  metronome.setTiming(120, [6, 8]);
  // Eighth-note beat = 0.25s, measure = 6 beats = 1.5s.
  assert.equal(metronome.getBeatNumber(0.25), 1);
  assert.equal(metronome.getMeasureNumber(1.49), 0);
  assert.equal(metronome.getMeasureNumber(1.5), 1);

  metronome.setTiming(120, [4, 4]);
  assert.equal(metronome.getBeatNumber(0.5), 1);
  assert.equal(metronome.getMeasureNumber(2), 1);
});

test('Metronome bounds active fades and cancels ticks queued for after a seek', () => {
  const sources: { stopTimes: number[]; onended: (() => void) | null }[] = [];
  const gains: ReturnType<typeof gain>[] = [];
  function gain() {
    const ramps: number[] = [];
    return { ramps, disconnected: false,
      gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime(_value: number, time: number) { ramps.push(time); } },
      connect() {}, disconnect() { this.disconnected = true; },
    };
  }
  const context = {
    currentTime: 0,
    sampleRate: 48000,
    createBuffer: (_channels: number, length: number, rate: number) => ({
      duration: length / rate, getChannelData: () => new Float32Array(length),
    }),
    createGain() { const node = gain(); gains.push(node); return node; },
    createBufferSource() {
      const stopTimes: number[] = [];
      const source = { stopTimes, onended: null, start() {}, connect() {}, stop(time: number) { stopTimes.push(time); } };
      sources.push(source);
      return source;
    },
  };
  const metronome = new Metronome();
  metronome.setContext(context as unknown as AudioContext, gain() as unknown as GainNode);
  metronome.playTick(0, 0);
  metronome.playTick(0.049, 0);
  context.currentTime = 0.047;
  metronome.clearScheduledTicks();
  metronome.stopAll();
  assert.deepEqual(sources.map((source) => source.stopTimes), [[0.05], [0.047]]);
  assert.deepEqual(gains[1].ramps, [0.05]);
  assert.deepEqual(gains[3].ramps, []);
  sources.forEach((source) => source.onended?.());
  assert.equal(gains[1].disconnected, true);
  assert.equal(gains[3].disconnected, true);
  metronome.playTick(0, 0.1);
  assert.equal(sources.length, 3);
  assert.deepEqual(sources[2].stopTimes, []);
});

test('Metronome clicks follow every tempo change of the tempo map', () => {
  const times: number[] = [];
  const metronome = new Metronome();
  metronome.setContext({
    currentTime: 0, sampleRate: 48000,
    createBuffer: (_channels: number, length: number) => ({ duration: 0.05, getChannelData: () => new Float32Array(length) }),
  } as unknown as AudioContext, {} as GainNode);
  metronome.playTick = (time: number) => { times.push(time); };
  // 120 BPM for one 4/4 measure, then 60 BPM.
  metronome.setTiming(120, [4, 4], {
    ppqn: 480,
    tempoMap: [{ tick: 0, mpqn: 500000 }, { tick: 1920, mpqn: 1000000 }],
  });
  metronome.scheduleTicks(1, 5, 0);
  assert.deepEqual(times, [1, 1.5, 2, 3, 4]);
  assert.equal(metronome.getMeasureNumber(5.9), 1);
  assert.equal(metronome.getBeatNumber(3), 1);
});

test('Metronome keeps recent tick keys when the audio clock is far ahead of the timeline', () => {
  let started = 0;
  let buffers = 0;
  const node = { gain: { value: 1 }, connect() {}, disconnect() {} };
  const context = {
    currentTime: 10_000, sampleRate: 48000,
    createBuffer: (_channels: number, length: number) => {
      buffers += 1;
      return { duration: 0.05, getChannelData: () => new Float32Array(length) };
    },
    createGain: () => node,
    createBufferSource: () => ({ connect() {}, start: () => { started += 1; }, stop() {}, onended: null }),
  } as unknown as AudioContext;
  const metronome = new Metronome();
  metronome.setContext(context, node as unknown as GainNode);
  metronome.setContext(context, node as unknown as GainNode);
  assert.equal(buffers, 2, 'tick sounds are generated once per context');
  for (let beat = 0; beat <= 1000; beat++) metronome.playTick(beat * 0.5, 10_000);
  metronome.playTick(500, 10_000);
  assert.equal(started, 1001, 'a tick that was just scheduled is not scheduled again');
});

test('Delay keeps the longest division at the slowest tempo', () => {
  let maxDelay = 0;
  const param = () => ({ value: 0 });
  const node = () => ({ gain: param(), delayTime: param(), connect() {}, disconnect() {} });
  const nodes: ReturnType<typeof node>[] = [];
  const delay = new DelayEffect({
    createGain: node,
    createDelay: (max: number) => { maxDelay = max; nodes.push(node()); return nodes[0]; },
  } as unknown as AudioContext);
  delay.setTiming(30, [4, 4]);
  delay.updateParams({ type: 'delay', enabled: true, params: { delayDivision: 4 } });
  assert.equal(nodes[0].delayTime.value, 8);
  assert.ok(maxDelay >= 8, `createDelay(${maxDelay}) cannot hold 8 s`);
});

test('countActiveBars lights bars from the bottom and only changes at thresholds', () => {
  assert.equal(countActiveBars(-Infinity), 0);
  assert.equal(countActiveBars(Number.NaN), 0);
  assert.equal(countActiveBars(-80), 0);
  assert.equal(countActiveBars(0), TOTAL_BARS);
  // Monotonic: a louder level never lights fewer bars.
  let previous = 0;
  for (let db = -70; db <= 0; db += 0.5) {
    const count = countActiveBars(db);
    assert.ok(count >= previous, `count dropped at ${db} dB`);
    previous = count;
  }
  // Nearby levels inside one segment map to the same count, so the meter does not rerender.
  assert.equal(countActiveBars(-0.2), countActiveBars(-0.1));
});

test('layoutMeter places bars on the pixels of the former flex column', () => {
  // Chromium이 높이 301px, 배율 1에서 그린 DOM 상자의 값이다.
  const layout = layoutMeter({ left: 272.5, top: 657, width: 14.5, height: 301 }, 1);
  assert.deepEqual(
    [layout.barWidth, layout.width, layout.height, layout.originX, layout.originY, layout.offsetX],
    [14, 14, 301, 0, 0, 0.5]
  );
  assert.equal(layout.segments.length, TOTAL_BARS);
  for (const [index, { y, height }] of layout.segments.entries()) {
    assert.ok(height >= 14 && height <= 15, `bar ${index} height ${height}`);
    if (index > 0) assert.equal(layout.segments[index - 1].y - (y + height), 1, `gap below bar ${index - 1}`);
  }
});

test('layoutMeter keeps the canvas on whole CSS and device pixels at fractional scales', () => {
  for (const ratio of [1.25, 1.5, 1.75, 2]) {
    const rect = { left: 273.5, top: 657, width: 14.5, height: 301 };
    const layout = layoutMeter(rect, ratio);
    for (const value of [rect.left + layout.offsetX, rect.top + layout.offsetY, layout.cssWidth, layout.cssHeight]) {
      assert.ok(Math.abs(value - Math.round(value)) < 1e-6, `CSS ${value} at ${ratio}`);
      assert.ok(Math.abs(value * ratio - Math.round(value * ratio)) < 1e-6, `device ${value} at ${ratio}`);
    }
    assert.equal(layout.width, Math.round(layout.cssWidth * ratio));
  }
});

test('partHoverStore notifies subscribers only when the hovered part changes', () => {
  setHoveredPartId(null);
  let notifications = 0;
  const unsubscribe = subscribeHoveredPartId(() => {
    notifications += 1;
  });
  setHoveredPartId('part-1');
  setHoveredPartId('part-1');
  setHoveredPartId('part-2');
  setHoveredPartId(null);
  unsubscribe();
  setHoveredPartId('part-3');
  assert.equal(notifications, 3);
  assert.equal(getHoveredPartId(), 'part-3');
  setHoveredPartId(null);
});

test('timing cache follows in-place tempo map edits', () => {
  clearTimingCache();
  const tempoMap = [{ tick: 0, mpqn: bpmToMpqn(120) }];
  assert.equal(getCachedTicksToSeconds(0, 480, tempoMap, [4, 4], 480).duration, 0.5);
  // updateBpm mutates the same tempo event object; the cache must not return the old result.
  tempoMap[0].mpqn = bpmToMpqn(60);
  assert.equal(getCachedTicksToSeconds(0, 480, tempoMap, [4, 4], 480).duration, 1);
});

test('level metering stops reading analysers while nothing sounds and resumes with a source', () => {
  const globals = globalThis as unknown as Record<string, unknown>;
  const originalRaf = globals.requestAnimationFrame;
  const originalCancel = globals.cancelAnimationFrame;
  const originalSource = playbackController.hasAudibleSource;
  const originalLevel = playbackController.getTrackLevel;
  let frame: (now: number) => void = () => {};
  globals.requestAnimationFrame = (callback: (now: number) => void) => { frame = callback; return 1; };
  globals.cancelAnimationFrame = () => {};
  let audible = false;
  let signal = -Infinity;
  let reads = 0;
  playbackController.hasAudibleSource = () => audible;
  playbackController.getTrackLevel = () => { reads += 1; return { left: signal, right: signal }; };
  try {
    const unsubscribe = audioLevelStore.subscribe('idle-meter', () => {});
    let now = 1000;
    const run = (seconds: number) => {
      const before = reads;
      for (const end = now + seconds * 1000; now < end; now += 40) frame(now);
      return reads - before;
    };
    run(11);
    assert.equal(run(5), 0, 'idle meters must not read');
    audible = true;
    assert.equal(run(1), 25, 'a new source resumes metering');
    audible = false;
    signal = -20;
    run(30);
    assert.equal(run(1), 25, 'an audible tail keeps metering');
    signal = -Infinity;
    assert.equal(run(8), 200, 'echo gaps up to the longest delay stay metered');
    run(3);
    assert.equal(run(5), 0);
    unsubscribe();
  } finally {
    globals.requestAnimationFrame = originalRaf;
    globals.cancelAnimationFrame = originalCancel;
    playbackController.hasAudibleSource = originalSource;
    playbackController.getTrackLevel = originalLevel;
  }
});

test('toolbar measure number follows tempo changes', () => {
  // 4/4 at PPQN 480: one measure at 120 BPM (2 s), then 60 BPM (4 s per measure).
  const tempoMap = [{ tick: 0, mpqn: 500000 }, { tick: 1920, mpqn: 1000000 }];
  assert.deepEqual(
    [0, 1.99, 2, 4, 5.99, 6].map(time => getMeasureNumberAtTime(time, tempoMap, [4, 4], 480)),
    [1, 1, 2, 2, 2, 3],
  );
});

test('playback time text never prints negative parts', () => {
  assert.deepEqual(
    [-1.2, -0.001, 0, 61.259, Number.NaN].map(formatPlaybackTime),
    ['0:00.00', '0:00.00', '0:00.00', '1:01.25', '0:00.00'],
  );
});

test('calculatePartDropPosition quantizes the base part to the nearest beat', () => {
  const result = calculatePartDropPosition({
    ...baseDropPositionParams,
    partDragOffset: { x: 30, y: 0 },
    isQuantizeEnabled: true,
  });

  assert.equal(result.baseTickDelta, 480);
  assert.equal(result.partDropPositions[0].newStartTick, 960);
});

test('calculatePartDropPosition preserves relative tracks within timeline boundaries', () => {
  const movedDown = calculatePartDropPosition({
    ...baseDropPositionParams,
    partDragOffset: { x: 0, y: 100 },
    isTrackMovingMode: true,
  });
  const movedAboveTimeline = calculatePartDropPosition({
    ...baseDropPositionParams,
    partDragOffset: { x: 0, y: -100 },
    isTrackMovingMode: true,
  });
  const movedBelowTimeline = calculatePartDropPosition({
    ...baseDropPositionParams,
    partDragOffset: { x: 0, y: 300 },
    isTrackMovingMode: true,
  });

  assert.equal(movedDown.baseNewTrackId, 'track-2');
  assert.deepEqual(movedDown.partDropPositions.map((position) => position.newTrackId), ['track-2', 'track-3']);
  assert.equal(movedAboveTimeline.baseNewTrackId, 'track-1');
  assert.equal(movedBelowTimeline.baseNewTrackId, 'track-3');
  assert.deepEqual(movedBelowTimeline.partDropPositions.map((position) => position.newTrackId), ['track-3', 'track-2']);
});

test('ticksToSeconds (tempoMap): startTick and duration are both correct (constant tempo)', () => {
  const tempoMap = [{ tick: 0, mpqn: bpmToMpqn(120) }];
  const timeSignature: [number, number] = [4, 4];
  const ppqn = 480;

  // 120 BPM => 1 quarter note = 0.5s; 480 ticks = 1 quarter note.
  const { startTime, duration } = ticksToSeconds(960, 480, undefined, timeSignature, ppqn, tempoMap);
  approxEqual(startTime, 1.0, 1e-9);
  approxEqual(duration, 0.5, 1e-9);
});

test('ticksToSeconds (tempoMap): tempo change is applied (startTime=0 case)', () => {
  const tempoMap = [
    { tick: 0, mpqn: bpmToMpqn(120) }, // 0.5s per quarter
    { tick: 480, mpqn: bpmToMpqn(60) }, // 1.0s per quarter
  ];
  const timeSignature: [number, number] = [4, 4];
  const ppqn = 480;

  // From tick 0..480: 0.5s, and 480..960: 1.0s => total 1.5s
  const { startTime, duration } = ticksToSeconds(0, 960, undefined, timeSignature, ppqn, tempoMap);
  approxEqual(startTime, 0.0, 1e-9);
  approxEqual(duration, 1.5, 1e-9);
});

test('ticksToSeconds (tempoMap): tempo change is applied (non-zero startTick)', () => {
  const tempoMap = [
    { tick: 0, mpqn: bpmToMpqn(120) }, // 0.5s per quarter
    { tick: 480, mpqn: bpmToMpqn(60) }, // 1.0s per quarter
  ];
  const timeSignature: [number, number] = [4, 4];
  const ppqn = 480;

  // startTick=480 => 0.5s, durationTicks=480 at 60 BPM => 1.0s
  const { startTime, duration } = ticksToSeconds(480, 480, undefined, timeSignature, ppqn, tempoMap);
  approxEqual(startTime, 0.5, 1e-9);
  approxEqual(duration, 1.0, 1e-9);
});

test('binary MIDI export clips to the part but only filters by locator overlap', () => {
  const track = { id: 't', name: 't', instrument: 'piano', volume: 1, pan: 0, effects: [], solo: false, mute: false, mutedBySolo: false };
  const part = { id: 'p', trackId: 't', startTick: 480, durationTicks: 480, notes: [
    { note: 60, velocity: 100, channel: 2, releaseVelocity: 43, startTick: -120, durationTicks: 240 },
    { note: 61, velocity: 100, startTick: 480, durationTicks: 120 },
    { note: 62, velocity: 100, startTick: 360, durationTicks: 240 },
  ] };
  const loaded = importMidiFileToProject(exportProjectToMidiFile({ version: 2, tracks: [track], midiParts: [part] }, 500, 900));
  const result = loaded.midiParts[0];
  assert.equal(result.startTick, 480);
  assert.deepEqual(result.notes.map(n => [n.note, n.startTick, n.durationTicks]), [[60, 0, 120], [62, 360, 120]]);
  assert.equal(result.notes[0].releaseVelocity, 43);
  assert.equal(result.notes[0].channel, 2);
});

test('exportProjectToSmf: same-tick NoteOff comes before NoteOn (same pitch retrigger)', () => {
  const project: Project = {
    version: 2,
    timing: {
      ppqn: 480,
      tempoMap: [{ tick: 0, mpqn: bpmToMpqn(120) }],
      timeSigMap: [{ tick: 0, num: 4, den: 4 }],
    },
    tracks: [
      {
        id: 'track-1',
        name: 'Track 1',
        instrument: 'piano',
        volume: 1.0,
        pan: 0.0,
        effects: [],
        solo: false,
        mute: false,
        mutedBySolo: false,
      },
    ],
    midiParts: [
      {
        id: 'part-1',
        trackId: 'track-1',
        startTick: 0,
        durationTicks: 960,
        notes: [
          { note: 60, velocity: 100, channel: 0, startTick: 0, durationTicks: 480 },
          { note: 60, velocity: 100, channel: 0, startTick: 480, durationTicks: 480 },
        ],
      },
    ],
    masterVolume: 1.0,
    masterPan: 0.0,
    masterEffects: [],
  };

  const smf = exportProjectToSmf(project);
  assert.equal(smf.header.format, 1);
  assert.equal(smf.tracks.length, 2, 'Expected conductor + 1 music track');

  const track = smf.tracks[1];
  const absTicks = absTicksFromDelta(track.events);

  // TrackName + first NoteOn are both at tick 0. TrackName should come first.
  assert.equal(track.events[0].type, 'Meta');
  assert.equal(track.events[0].metaType, 'TrackName');
  assert.equal(absTicks[0], 0);
  assert.equal(track.events[1].type, 'ProgramChange');
  assert.equal(absTicks[1], 0);
  // The volume and pan sliders follow as CC7 and CC10, before the note.
  assert.deepEqual(track.events.slice(2, 4).map(e => [e.type, e.controller, e.value]),
    [['ControlChange', 7, 120], ['ControlChange', 10, 64]]);
  assert.equal(track.events[4].type, 'NoteOn');
  assert.equal(absTicks[4], 0);

  // At tick 480 we should have NoteOff then NoteOn (retrigger same pitch).
  const at480 = track.events
    .map((e, i) => ({ e, t: absTicks[i] }))
    .filter(({ t }) => t === 480)
    .map(({ e }) => e.type);

  assert.deepEqual(at480, ['NoteOff', 'NoteOn']);
});

test('pedal lane projection and edits preserve raw overlapping channel events', () => {
  const part: MidiPart = { id: 'p', trackId: 't', startTick: 0, durationTicks: 960, notes: [],
    controlChanges: [[0, 2, 127], [120, 5, 90], [240, 2, 23]].map(([tick, channel, value]) => ({ controller: 64, tick, channel, value })) };
  const ranges = readSustainRanges(part);
  assert.deepEqual(ranges.map(r => [r.startTick, r.endTick]), [[0, 240], [120, 960]]);
  assert.equal(editSustainRanges(part, ranges, ranges).changes, part.controlChanges);
  const next = [{ ...ranges[0], startTick: 130 }, ranges[1], { startTick: 300, endTick: 350 }];
  const edited = editSustainRanges(part, ranges, next, new Set([0]));
  assert.deepEqual(edited.changes.map(e => [e.tick, e.channel, e.value]), [[130,2,127],[120,5,90],[240,2,23],[300,2,100],[350,2,0]]);
  assert.deepEqual([...edited.indices], [1]);
});

test('MIDI merge plans reuse slots, append only missing tracks and rescale absolute endpoints', () => {
  const track = { id: 'a', name: 'A', instrument: 'pad', volume: 1, pan: 0, effects: [], solo: false, mute: false, mutedBySolo: false };
  const source: Project = { version: 2, timing: { ppqn: 960, tempoMap: [], timeSigMap: [] },
    tracks: [track, { ...track, id: 'b' }], midiParts: [
      { id: 'p', trackId: 'b', startTick: 3, durationTicks: 1920,
        notes: [{ note: 60, velocity: 80, startTick: 1, durationTicks: 960 }, { note: 61, velocity: 80, startTick: 1919, durationTicks: 1 }],
        controlChanges: [{ tick: 5, controller: 64, value: 127, channel: 2 }] },
    ] };
  const destination: Project = { ...source, timing: { ppqn: 480, tempoMap: [], timeSigMap: [] }, midiParts: [],
    tracks: Array.from({ length: 9 }, (_, i) => ({ ...track, id: `d${i}`, instrument: 'lead' })) };
  const plan = planMidiMerge(source, destination, 9, false, 'id');
  assert.equal(plan.tracks.length, 1);
  assert.equal(plan.parts[0].trackId, plan.tracks[0].id);
  assert.equal(plan.parts[0].startTick, 2);
  assert.deepEqual(plan.parts[0].notes.map(n => [n.startTick, n.durationTicks]), [[0, 480], [959, 1]]);
  assert.equal(plan.parts[0].controlChanges?.[0].tick, 2);
  const flat = planMidiMerge(source, destination, 8, true, 'flat');
  assert.equal(flat.tracks.length, 0);
  assert.equal(flat.parts[0].trackId, 'd7');
  assert.throws(() => planMidiMerge(source, destination, 10, false, 'overflow'), /10-track/);
  assert.equal(destination.tracks.length, 9);
  assert.equal(source.midiParts[0].notes[0].durationTicks, 960);
});

test('native GM instruments and controllers survive a binary export with globally compatible channels', () => {
  const instruments = ['piano', 'bass', 'lead', 'pad', 'drum'];
  const tracks = instruments.map(instrument => ({ id: instrument, name: instrument, instrument,
    volume: 1, pan: 0, effects: [], mute: false, solo: false, mutedBySolo: false }));
  const project: Project = { version: 2, tracks, midiParts: tracks.map(t => ({
    id: t.id, trackId: t.id, startTick: 0, durationTicks: 1920,
    notes: [{ note: 60, velocity: 80, channel: 0, startTick: 0, durationTicks: 480 }],
    controlChanges: [{ controller: 64, value: 127, channel: 0, tick: 0 }],
  })) };
  const bytes = exportProjectToMidiFile(project);
  assert.deepEqual(importMidiFileToProject(bytes).tracks.map(t => t.instrument), instruments);
  const smf = parseSmfFromBinary(bytes);
  const state = new Map<number, number>();
  const channels: number[] = [];
  const expected = [0, 33, 80, 89];
  for (const [index, track] of smf.tracks.slice(1).entries()) {
    const on = track.events.findIndex(e => e.type === 'NoteOn');
    const pc = track.events.findIndex(e => e.type === 'ProgramChange');
    const ch = track.events[on].channel!;
    if (index < 4) {
      assert.ok(pc >= 0 && pc < on);
      assert.equal(track.events[pc].deltaTime, 0);
      state.set(ch, track.events[pc].program!);
    } else assert.equal(ch, 9);
    assert.ok(track.events.filter(e => e.channel !== undefined).every(e => e.channel === ch));
    channels.push(ch);
  }
  assert.deepEqual(channels.slice(0, 4).map(ch => state.get(ch)), expected);
  assert.equal(new Set(channels).size, 5);
  project.midiParts[0].notes.push({ note: 38, velocity: 90, channel: 9, startTick: 960, durationTicks: 240 });
  const ranged = parseSmfFromBinary(exportProjectToMidiFile(project, 960, 1200));
  assert.equal(ranged.tracks[1].events.find(e => e.type === 'NoteOn')?.channel, 9);
  const crowded: Project = { ...project, tracks: tracks.slice(0, 2), midiParts: [
    { ...project.midiParts[0], notes: [], controlChanges: Array.from({ length: 16 }, (_, channel) =>
      ({ tick: 0, channel, controller: 64, value: 0 })).filter(cc => cc.channel !== 9) },
    project.midiParts[1],
  ] };
  const warn = console.warn;
  const warnings: string[] = [];
  console.warn = message => warnings.push(String(message));
  try {
    const fallback = parseSmfFromBinary(exportProjectToMidiFile(crowded));
    assert.equal(fallback.tracks[2].events.find(e => e.type === 'NoteOn')?.channel, 0);
    assert.equal(warnings.length, 1);
  } finally { console.warn = warn; }
});

test('MIDI lane numbers count created lanes, including named tracks, but not the conductor', () => {
  const conductor = Uint8Array.from([0, 255, 81, 3, 7, 161, 32, 0, 255, 47, 0]);
  const music = [0, 0x90, 60, 80, 96, 0x80, 60, 0, 0, 255, 47, 0];
  const named = Uint8Array.from([0, 255, 3, 3, ...new TextEncoder().encode('Pad'), ...music]);
  const bytes = makeSmfBinary({ format: 1, tracks: 4, timeDivision: 96,
    trackData: [conductor, Uint8Array.from(music), named, Uint8Array.from(music)] });
  const project = importMidiFileToProject(bytes);
  assert.deepEqual(project.tracks.map(({ id, name }) => [id, name]), [
    ['track-1', 'Track 1'], ['track-2', 'Pad'], ['track-3', 'Track 3'],
  ]);
  assert.deepEqual(project.midiParts.map(part => part.trackId), ['track-1', 'track-2', 'track-3']);
});

const boundsTrack: Project['tracks'][number] = {
  id: 'bounds', name: 'Bounds', instrument: 'piano', volume: 1, pan: 0,
  effects: [], solo: false, mute: false, mutedBySolo: false,
};

test('dense MIDI notes retain every tick and the final EndOfTrack through binary round-trip', () => {
  const noteCount = 150_000;
  const endTick = noteCount * 10;
  const bytes = exportProjectToMidiFile({
    version: 2, tracks: [boundsTrack],
    midiParts: [{
      id: 'dense', trackId: boundsTrack.id, startTick: 0, durationTicks: endTick,
      notes: Array.from({ length: noteCount }, (_, index) => ({
        note: 60, velocity: 100, startTick: index * 10, durationTicks: 10,
      })),
    }],
  });
  const { events } = parseSmfFromBinary(bytes).tracks[1];
  assert.equal(events.at(-1)?.metaType, 'EndOfTrack');
  assert.equal(absTicksFromDelta(events).at(-1), endTick);
  const imported = importMidiFileToProject(bytes);
  assert.equal(imported.midiParts.length, 1);
  const part = imported.midiParts[0];
  assert.equal(part.startTick, 0);
  assert.equal(part.durationTicks, endTick);
  assert.equal(part.notes.length, noteCount);
  for (let index = 0; index < noteCount; index++) {
    assert.equal(part.notes[index].startTick, index * 10);
    assert.equal(part.notes[index].durationTicks, 10);
  }
});

test('CC-only MIDI bounds use the first and last controller ticks', () => {
  const bytes = exportProjectToMidiFile({
    version: 2, tracks: [boundsTrack],
    midiParts: [{
      id: 'controllers', trackId: boundsTrack.id, startTick: 480, durationTicks: 960, notes: [],
      controlChanges: [
        { tick: 120, controller: 64, value: 127 },
        { tick: 840, controller: 64, value: 0 },
      ],
    }],
  });
  const imported = importMidiFileToProject(bytes);
  assert.equal(imported.midiParts.length, 1);
  const part = imported.midiParts[0];
  assert.equal(part.startTick, 600);
  assert.equal(part.durationTicks, 720);
  assert.equal(part.notes.length, 0);
  assert.deepEqual(part.controlChanges?.map(cc => [cc.tick, cc.controller, cc.value]),
    [[0, 64, 127], [720, 64, 0]]);
});

test('empty and conductor MIDI tracks end at their last event without creating parts', () => {
  const bytes = exportProjectToMidiFile({
    version: 2, tracks: [boundsTrack], midiParts: [],
    timing: {
      ppqn: 480,
      tempoMap: [{ tick: 0, mpqn: 500_000 }, { tick: 1920, mpqn: 600_000 }],
      timeSigMap: [{ tick: 0, num: 4, den: 4 }],
    },
  });
  const smf = parseSmfFromBinary(bytes);
  assert.equal(smf.tracks.length, 2);
  for (const [index, expectedTick] of [1920, 0].entries()) {
    const { events } = smf.tracks[index];
    assert.equal(events.at(-1)?.metaType, 'EndOfTrack');
    assert.equal(absTicksFromDelta(events).at(-1), expectedTick);
  }
  assert.equal(importMidiFileToProject(bytes).midiParts.length, 0);
});

const smfHeader = (tracks: number, length = 6, division = 480) => [
  0x4d, 0x54, 0x68, 0x64, ...u32be(length), ...u16be(1), ...u16be(tracks), ...u16be(division),
  ...new Array(Math.max(0, length - 6)).fill(0),
];
const smfChunk = (id: string, data: number[], declared = data.length) =>
  [...Array.from(id, c => c.charCodeAt(0)), ...u32be(declared), ...data];
const shortNote = [0, 0x90, 60, 80, 96, 0x80, 60, 0, 0, 0xff, 0x2f, 0];

test('a truncated track with a huge or negative length fails quickly with a clear error', () => {
  for (const declared of [0x0fffffff, 0xfffffff0]) {
    const bytes = Uint8Array.from([...smfHeader(1), ...smfChunk('MTrk', [0, 0x90, 60, 80], declared)]);
    const started = Date.now();
    assert.throws(() => parseSmfFromBinary(bytes), /truncated/);
    assert.ok(Date.now() - started < 500);
  }
});

test('a wrong track length is tolerated when EndOfTrack is present', () => {
  const bytes = Uint8Array.from([...smfHeader(1), ...smfChunk('MTrk', shortNote, shortNote.length + 9)]);
  assert.equal(importMidiFileToProject(bytes).midiParts[0].notes.length, 1);
});

test('variable-length quantities longer than four bytes are rejected', () => {
  const bytes = Uint8Array.from([...smfHeader(1), ...smfChunk('MTrk', [0x81, 0x80, 0x80, 0x80, 0, ...shortNote])]);
  assert.throws(() => parseSmfFromBinary(bytes), /variable-length/);
});

test('unknown chunks and a longer MThd are skipped', () => {
  const bytes = Uint8Array.from([...smfHeader(1, 8), ...smfChunk('XFIH', [1, 2, 3]), ...smfChunk('MTrk', shortNote)]);
  assert.equal(importMidiFileToProject(bytes).midiParts[0].notes.length, 1);
  assert.throws(() => parseSmfFromBinary(Uint8Array.from([...smfHeader(1), ...smfChunk('XFIH', [1])])), /missing track 1/);
});

test('zero division, zero tempo and a zero time signature numerator never reach the project', () => {
  assert.throws(() => parseSmfFromBinary(Uint8Array.from([...smfHeader(1, 6, 0), ...smfChunk('MTrk', shortNote)])), /division/);
  const meta = [0, 0xff, 0x51, 3, 0, 0, 0, 0, 0xff, 0x58, 4, 0, 2, 24, 8, 0, 0xff, 0x58, 4, 4, 200, 24, 8];
  const { timing } = importMidiFileToProject(Uint8Array.from([...smfHeader(1), ...smfChunk('MTrk', [...meta, ...shortNote])]));
  assert.deepEqual(timing?.tempoMap, [{ tick: 0, mpqn: 500000 }]);
  assert.deepEqual(timing?.timeSigMap, [{ tick: 0, num: 4, den: 4 }]);
});

test('notes without a Note Off are closed at the end of the track', () => {
  // Two notes held, the track ends 200 ticks after the last Note On.
  const data = [0, 0x90, 60, 80, 96, 0x90, 64, 70, 0x81, 0x48, 0xff, 0x2f, 0];
  const part = importMidiFileToProject(Uint8Array.from([...smfHeader(1), ...smfChunk('MTrk', data)])).midiParts[0];
  assert.deepEqual(part.notes.map(n => [n.note, n.startTick, n.durationTicks]), [[60, 0, 296], [64, 96, 200]]);
  assert.equal(part.durationTicks, 296);
});

test('tempo export rounds mpqn and clamps it to 24 bits', () => {
  const bytes = exportProjectToMidiFile({
    version: 2, tracks: [boundsTrack], midiParts: [],
    timing: {
      ppqn: 480, timeSigMap: [{ tick: 0, num: 4, den: 4 }],
      // 70 BPM (857142.857 us) and 3 BPM (20,000,000 us, above 0xFFFFFF).
      tempoMap: [{ tick: 0, mpqn: 60000000 / 70 }, { tick: 480, mpqn: 60000000 / 3 }],
    },
  });
  assert.deepEqual(importMidiFileToProject(bytes).timing?.tempoMap.map(t => t.mpqn), [857143, 0xffffff]);
});

test('range export keeps the pedal state that the selected notes hear', () => {
  const project: Project = {
    version: 2, tracks: [boundsTrack],
    timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 500000 }], timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
    midiParts: [
      { id: 'pedal', trackId: boundsTrack.id, startTick: 0, durationTicks: 480, notes: [],
        controlChanges: [{ tick: 0, controller: 64, value: 127 }] },
      { id: 'music', trackId: boundsTrack.id, startTick: 480, durationTicks: 4800,
        notes: [
          { note: 60, velocity: 100, startTick: 0, durationTicks: 480 },
          { note: 64, velocity: 100, startTick: 600, durationTicks: 960 },
          { note: 67, velocity: 100, startTick: 4000, durationTicks: 120 },
        ],
        // Released and pressed again after the range end while the second note still sounds.
        controlChanges: [
          { tick: 800, controller: 64, value: 0 },
          { tick: 1200, controller: 64, value: 127 },
          { tick: 1920, controller: 64, value: 0 },
          { tick: 4200, controller: 64, value: 127 },
        ] },
    ],
  };
  const heard = (source: Project) => buildPlaybackEvents(source)
    .filter(event => event.note.note !== 67)
    .map(event => [event.note.note, event.startTime, event.duration]);
  const ranged = importMidiFileToProject(exportProjectToMidiFile(project, 720, 1140));
  assert.deepEqual(heard(ranged), heard(project));
});

test('trimmed parts with controllers outside their bounds sound the same after MIDI export', () => {
  const project: Project = {
    version: 2, tracks: [boundsTrack],
    timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 500000 }], timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
    midiParts: [{ id: 'trimmed', trackId: boundsTrack.id, startTick: 960, durationTicks: 960,
      notes: [{ note: 60, velocity: 100, startTick: -240, durationTicks: 2400 }],
      // A pedal-down hidden by a left trim and its release hidden by a right trim.
      controlChanges: [{ tick: -480, controller: 64, value: 127 }, { tick: 1440, controller: 64, value: 0 }] }],
  };
  const heard = (source: Project) => buildPlaybackEvents(source).map(e => [e.note.note, e.startTime, e.duration]);
  assert.deepEqual(heard(project), [[60, 1, 1.5]]);
  assert.deepEqual(heard(importMidiFileToProject(exportProjectToMidiFile(project))), heard(project));
});

test('running-status ProgramChange stops at the track chunk boundary', () => {
  for (const [tail, programs] of [
    [[7, 35], [33, 35]], // Last byte in the chunk is the program payload.
    [[7], [33]],         // Delta only: never borrow a byte from the next MTrk.
  ] as const) {
    const bytes = makeSmfBinary({ format: 1, tracks: 2, timeDivision: 96, trackData: [
      Uint8Array.from([0, 0xc0, 33, ...tail]),
      Uint8Array.from([0, 0x90, 60, 80, 96, 0x80, 60, 0, 0, 255, 47, 0]),
    ] });
    const smf = parseSmfFromBinary(bytes);
    assert.deepEqual(smf.tracks[0].events.map(event => event.program), programs);
    assert.equal(smf.tracks[1].events[0].type, 'NoteOn');
  }
});

test('SMF track roles preserve channels and use the program sounding at each note', () => {
  for (const [channel, program, expected] of [[9, 33, 'drum'], [0, 35, 'bass'], [1, 83, 'lead'], [2, 94, 'pad'], [1, 23, 'organ'], [1, 119, 'piano']] as const) {
    const music = [0, 0xc0 + channel, 0, 4, program, 3, 0x90 + channel, 60, 80, 96, 0x80 + channel, 60, 0, 0, 255, 47, 0];
    const bytes = makeSmfBinary({ format: 1, tracks: 2, timeDivision: 96,
      trackData: [Uint8Array.from([0,255,81,3,7,161,32,0,255,47,0]), Uint8Array.from(music)] });
    const project = importMidiFileToProject(bytes);
    assert.equal(project.tracks.length, 1);
    assert.equal(project.tracks[0].instrument, expected);
    assert.equal(project.midiParts[0].startTick, 7);
    assert.equal(project.midiParts[0].notes[0].channel, channel);
    assert.equal(importMidiFileToProject(exportProjectToMidiFile(project)).tracks.length, 1);
  }
  const mixed = importMidiFileToProject(makeSmfBinary({ format: 0, tracks: 1, timeDivision: 96,
    trackData: [Uint8Array.from([0,0x99,38,90,0,0x90,60,80,96,0x89,38,0,0,0x80,60,0,0,255,47,0])] }));
  assert.equal(mixed.tracks.length, 1);
  assert.equal(mixed.tracks[0].instrument, 'piano');
  assert.equal(mixed.midiParts[0].notes.length, 2);
});

test('MidiParser: unsupported channel events + SysEx + running status do not desync SMF parsing', () => {
  // Build a single-track SMF that includes notes plus unsupported events.
  // The test ensures the parser skips unsupported events WITHOUT breaking note parsing.
  const ppqn = 480;

  const track: number[] = [];

  // Delta 0: NoteOn ch0 (status), note 60, vel 100
  track.push(...vlq(0), 0x90, 0x3c, 0x64);
  // Delta 0: Running-status NoteOn (no status), note 64, vel 100
  track.push(...vlq(0), 0x40, 0x64);

  // Delta 0: CC ch0 (Volume=64)
  track.push(...vlq(0), 0xb0, 0x07, 0x40);
  // Delta 0: Running-status CC (Pan=32) - unsupported but must be skipped safely
  track.push(...vlq(0), 0x0a, 0x20);

  // Delta 480: NoteOff ch0 (status), note 60, vel 64
  track.push(...vlq(480), 0x80, 0x3c, 0x40);
  // Delta 0: Running-status NoteOff (no status), note 64, vel 64
  track.push(...vlq(0), 0x40, 0x40);

  // Delta 0: ProgramChange ch0 -> program 5 (unsupported but must be skipped)
  track.push(...vlq(0), 0xc0, 0x05);
  // Delta 0: Running-status ProgramChange (program 7) - unsupported but must be skipped safely
  track.push(...vlq(0), 0x07);

  // Delta 0: PitchBend ch0 (LSB=0, MSB=64) centered (unsupported but must be skipped)
  track.push(...vlq(0), 0xe0, 0x00, 0x40);

  // Delta 0: SysEx F0, length 3, payload 01 02 03
  track.push(...vlq(0), 0xf0, ...vlq(3), 0x01, 0x02, 0x03);

  // Delta 0: End of Track meta
  track.push(...vlq(0), 0xff, 0x2f, 0x00);

  const smfBin = makeSmfBinary({
    format: 0,
    tracks: 1,
    timeDivision: ppqn,
    trackData: [new Uint8Array(track)],
  });

  const project = importMidiFileToProject(smfBin);
  assert.ok(project.midiParts.length >= 1, 'Expected at least one imported MidiPart');
  assert.ok(project.midiParts[0].notes.length === 2, 'Expected exactly two notes to survive import');

  // Ensure both notes are present with correct tick ranges.
  const notes = [...project.midiParts[0].notes].sort((a, b) => a.note - b.note);
  assert.equal(notes[0].note, 60);
  assert.equal(notes[0].channel ?? 0, 0);
  assert.equal(notes[0].startTick, 0);
  assert.equal(notes[0].durationTicks, 480);

  assert.equal(notes[1].note, 64);
  assert.equal(notes[1].channel ?? 0, 0);
  assert.equal(notes[1].startTick, 0);
  assert.equal(notes[1].durationTicks, 480);
});

test('MidiParser: skipped event delta-time is preserved for supported notes', () => {
  const ppqn = 480;
  const track: number[] = [];

  // Delta 0: NoteOn ch0 (status), note 60, vel 100
  track.push(...vlq(0), 0x90, 0x3c, 0x64);
  // Delta 240: CC ch0 (unsupported, should not collapse timing)
  track.push(...vlq(240), 0xb0, 0x07, 0x40);
  // Delta 0: NoteOff ch0 (status), note 60, vel 64
  track.push(...vlq(0), 0x80, 0x3c, 0x40);
  // Delta 0: End of Track meta
  track.push(...vlq(0), 0xff, 0x2f, 0x00);

  const smfBin = makeSmfBinary({
    format: 0,
    tracks: 1,
    timeDivision: ppqn,
    trackData: [new Uint8Array(track)],
  });

  const project = importMidiFileToProject(smfBin);
  assert.ok(project.midiParts.length >= 1, 'Expected at least one imported MidiPart');
  assert.ok(project.midiParts[0].notes.length === 1, 'Expected exactly one note to survive import');

  const note = project.midiParts[0].notes[0];
  assert.equal(note.startTick, 0);
  assert.equal(note.durationTicks, 240);
});

test('MidiParser: format 2 is rejected', () => {
  const ppqn = 480;
  const track: number[] = [];

  track.push(...vlq(0), 0xff, 0x2f, 0x00);

  const smfBin = makeSmfBinary({
    format: 2,
    tracks: 1,
    timeDivision: ppqn,
    trackData: [new Uint8Array(track)],
  });

  assert.throws(
    () => importMidiFileToProject(smfBin),
    /format 2|Unsupported SMF format/i
  );
});

test('MidiParser: EndOfTrack padding does not desync track parsing', () => {
  const ppqn = 480;
  const track1: number[] = [];
  const track2: number[] = [];

  track1.push(...vlq(0), 0x90, 0x3c, 0x40);
  track1.push(...vlq(480), 0x80, 0x3c, 0x40);
  track1.push(...vlq(0), 0xff, 0x2f, 0x00);
  track1.push(0x00, 0x00);

  track2.push(...vlq(0), 0x90, 0x40, 0x40);
  track2.push(...vlq(480), 0x80, 0x40, 0x40);
  track2.push(...vlq(0), 0xff, 0x2f, 0x00);

  const smfBin = makeSmfBinary({
    format: 1,
    tracks: 2,
    timeDivision: ppqn,
    trackData: [new Uint8Array(track1), new Uint8Array(track2)],
  });

  const project = importMidiFileToProject(smfBin);
  assert.equal(project.tracks.length, 2);
  assert.equal(project.midiParts.length, 2);

  const notes = project.midiParts.flatMap((part) => part.notes).sort((a, b) => a.note - b.note);
  assert.equal(notes[0].note, 60);
  assert.equal(notes[1].note, 64);
});

test('exportProjectToSmf: time signature denominator is normalized', () => {
  const project: Project = {
    version: 2,
    timing: {
      ppqn: 480,
      tempoMap: [{ tick: 0, mpqn: bpmToMpqn(120) }],
      timeSigMap: [{ tick: 0, num: 4, den: 3 }],
    },
    tracks: [
      {
        id: 'track-1',
        name: 'Track 1',
        instrument: 'piano',
        volume: 1.0,
        pan: 0.0,
        effects: [],
        solo: false,
        mute: false,
        mutedBySolo: false,
      },
    ],
    midiParts: [],
    masterVolume: 1.0,
    masterPan: 0.0,
    masterEffects: [],
  };

  const smf = exportProjectToSmf(project);
  const timeSigEvent = smf.tracks[0].events.find(
    (event) => event.type === 'Meta' && event.metaType === 'TimeSignature'
  );
  assert.ok(timeSigEvent && timeSigEvent.metaData, 'Expected TimeSignature meta event');
  assert.equal(timeSigEvent.metaData[1], 2);
});

test('exportProjectToSmf: note data is clamped to MIDI ranges', () => {
  const project: Project = {
    version: 2,
    timing: {
      ppqn: 480,
      tempoMap: [{ tick: 0, mpqn: bpmToMpqn(120) }],
      timeSigMap: [{ tick: 0, num: 4, den: 4 }],
    },
    tracks: [
      {
        id: 'track-1',
        name: 'Track 1',
        instrument: 'piano',
        volume: 1.0,
        pan: 0.0,
        effects: [],
        solo: false,
        mute: false,
        mutedBySolo: false,
      },
    ],
    midiParts: [
      {
        id: 'part-1',
        trackId: 'track-1',
        startTick: 0,
        durationTicks: 480,
        notes: [
          {
            note: 200,
            velocity: -10,
            channel: 40,
            releaseVelocity: 300,
            startTick: 0,
            durationTicks: 480,
          },
        ],
      },
    ],
    masterVolume: 1.0,
    masterPan: 0.0,
    masterEffects: [],
  };

  const smf = exportProjectToSmf(project);
  const track = smf.tracks[1];
  const noteOn = track.events.find((event) => event.type === 'NoteOn');
  const noteOff = track.events.find((event) => event.type === 'NoteOff');

  assert.ok(noteOn && noteOff, 'Expected NoteOn and NoteOff events');
  assert.equal(noteOn.channel, 15);
  assert.equal(noteOn.note, 127);
  assert.equal(noteOn.velocity, 0);
  assert.equal(noteOff.velocity, 127);
});

test('measureToTicks respects beat unit (6/8)', () => {
  const ppqn = 480;
  const { startTick, durationTicks } = measureToTicks(1, 1, [6, 8], ppqn);
  assert.equal(startTick, 1440);
  assert.equal(durationTicks, 1440);
});

test('ticksToMeasure respects beat unit (6/8)', () => {
  const ppqn = 480;
  const { measureStart, measureDuration } = ticksToMeasure(1440, 1440, [6, 8], ppqn);
  approxEqual(measureStart, 1, 1e-9);
  approxEqual(measureDuration, 1, 1e-9);
});

test('buildPlaybackEvents isolates sustain by track and MIDI channel', () => {
  const track = (id: string, instrument = 'piano') => ({
    id,
    name: id,
    instrument,
    volume: 1,
    pan: 0,
    effects: [],
    solo: false,
    mute: false,
    mutedBySolo: false,
  });
  const project: Project = {
    version: 2,
    timing: {
      ppqn: 480,
      tempoMap: [{ tick: 0, mpqn: bpmToMpqn(120) }],
      timeSigMap: [{ tick: 0, num: 4, den: 4 }],
    },
    tracks: [track('pedal-track'), track('other-track', 'bass')],
    midiParts: [
      {
        id: 'pedal-part',
        trackId: 'pedal-track',
        startTick: 0,
        durationTicks: 960,
        notes: [
          { note: 60, velocity: 100, channel: 0, startTick: 120, durationTicks: 120 },
          { note: 62, velocity: 100, channel: 1, startTick: 120, durationTicks: 120 },
        ],
        controlChanges: [
          { tick: 0, controller: 64, value: 127, channel: 0 },
          { tick: 960, controller: 64, value: 0, channel: 0 },
        ],
      },
      {
        id: 'other-part',
        trackId: 'other-track',
        startTick: 0,
        durationTicks: 480,
        notes: [
          { note: 64, velocity: 100, channel: 0, startTick: 120, durationTicks: 120 },
        ],
      },
    ],
    masterVolume: 1,
    masterPan: 0,
    masterEffects: [],
  };

  const events = buildPlaybackEvents(project);
  const sustained = events.find((event) => event.track.id === 'pedal-track' && event.note.channel === 0);
  const otherChannel = events.find((event) => event.track.id === 'pedal-track' && event.note.channel === 1);
  const otherTrack = events.find((event) => event.track.id === 'other-track');

  assert.ok(sustained && otherChannel && otherTrack);
  approxEqual(sustained.duration, 0.875);
  approxEqual(otherChannel.duration, 0.125);
  approxEqual(otherTrack.duration, 0.125);

  // 모르는 ID는 대체 악기로 소리 내고, 오디오 트랙의 ID만 노트를 내지 않는다.
  for (const instrument of ['pad', 'lead', 'future-instrument', 'audio']) {
    project.tracks[1].instrument = instrument;
    assert.equal(buildPlaybackEvents(project).some(event => event.track.id === 'other-track'), instrument !== 'audio');
  }
});

test('resolveSustainDrawEndTime preserves drag length and defaults clicks to one beat', () => {
  approxEqual(resolveSustainDrawEndTime(2, 4.5, 50, 0.5), 4.5);
  approxEqual(resolveSustainDrawEndTime(2, 2.02, 50, 0.5), 2.5);
  approxEqual(resolveSustainDrawEndTime(2, undefined, 50, 0.5), 2.5);
});

test('a dragged sustain range keeps its length and stays inside the part', () => {
  const range = { startTick: 480, endTick: 960 };
  assert.deepEqual(moveSustainRange(range, 5000, 1920), { startTick: 1440, endTick: 1920 });
  assert.deepEqual(moveSustainRange(range, -5000, 1920), { startTick: 0, endTick: 480 });
  // 퀀타이즈가 끝 너머로 당겨도 파트 안에 남는다.
  assert.deepEqual(moveSustainRange(range, 960, 1920, () => 1920), { startTick: 1440, endTick: 1920 });
});

test('Glassy Snow applies independent sustain to every measure of both MIDI tracks', () => {
  const midi = parseSmfFromBinary(
    readFileSync('public/samples/midi-files/Jace - Glassy Snow.mid')
  );
  const measureTicks = midi.header.timeDivision * 4;
  const endTick = measureTicks * 41;

  for (const trackIndex of [1, 2]) {
    let absoluteTick = 0;
    const sustainEvents = midi.tracks[trackIndex].events.flatMap((event) => {
      absoluteTick += event.deltaTime;
      return event.type === 'ControlChange' && event.controller === 64
        ? [{ tick: absoluteTick, value: event.value, channel: event.channel }]
        : [];
    });

    const expected = [{ tick: 0, value: 127, channel: 0 }];
    for (let tick = measureTicks; tick < endTick; tick += measureTicks) {
      expected.push({ tick, value: 0, channel: 0 });
      expected.push({ tick, value: 127, channel: 0 });
    }
    expected.push({ tick: endTick, value: 0, channel: 0 });

    assert.deepEqual(sustainEvents, expected);
  }
});

test('component CSS modules use color tokens instead of raw colors', () => {
  assert.deepEqual(findComponentColorViolations(), []);
  assert.equal(findRawColors('components/Example.module.css', '.label { color: #aaaaaa; }').length, 1);
});

console.log('\n' + '='.repeat(60));
console.log(`\nResult: ${passCount}/${testCount} passed`);
if (failCount > 0) process.exit(1);
