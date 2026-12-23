import assert from 'node:assert/strict';
import {
  calculateMeasureMarkersInRange,
  calculatePartDropPosition,
  calculateSplitMeasure,
  calculateSplitPreviewX,
  calculateTotalWidth,
} from '../../src/components/EventDisplay/EventDisplayCalculations';
import { summarizeClipNotes, visibleClipTicks } from '../../src/components/EventDisplay/clipThumbnail';
import { createPartTimeMapper } from '../../src/domain/timing/partTimeMapper';
import { createArrangementGrid } from '../../src/components/EventDisplay/arrangementGrid';
import { calculateLanePositions, findLaneByPitch } from '../../src/components/MidiEditor/MidiEditorCalculations';
import { faderPositionToVolume, formatVolumeDb, volumeToFaderPosition } from '../../src/utils/volumeFader';

function test(name: string, fn: () => void) {
  fn();
  console.log(`PASS ${name}`);
}

// 120 BPM 두 마디(4초) 뒤에 60 BPM으로 느려진다.
const tempoMap = [{ tick: 0, mpqn: 500000 }, { tick: 3840, mpqn: 1000000 }];
const meter: [number, number] = [4, 4];
const grid = createArrangementGrid(tempoMap, meter, 480);

test('timeline width covers the last clip and never shrinks below the default', () => {
  const base = calculateTotalWidth(120, 50);
  assert.equal(base, 150 * 2 * 50);
  assert.equal(calculateTotalWidth(120, 50, 10), base);
  // 400마디(800초)에서 끝나는 곡은 16마디(32초)의 여유까지 폭에 들어온다.
  assert.equal(calculateTotalWidth(120, 50, 800), 832 * 50);
});

test('measure markers follow tempo changes', () => {
  const markers = calculateMeasureMarkersInRange(grid, 50, 0, 0, 12);
  assert.deepEqual(markers.slice(0, 5).map((marker) => marker.x), [0, 100, 200, 400, 600]);
});

test('a single tempo keeps the previous measure positions', () => {
  const uniform = createArrangementGrid([{ tick: 0, mpqn: 60_000_000 / 93 }], [6, 8], 960);
  for (let measure = 0; measure < 200; measure++) {
    assert.ok(Math.abs(uniform.measureTime(measure) - measure * 6 * (60 / 93) / 2) < 1e-9);
  }
});

test('clip drop converts the dragged distance through the tempo map', () => {
  const result = calculatePartDropPosition({
    partDragStart: { x: 200, y: 0, partStartTick: 3840, partTrackId: 't', clickOffsetX: 0 },
    partDragOffset: { x: 200, y: 0 },
    draggedPartsInfo: [{ partId: 'p', originalStartTick: 3840, originalTrackId: 't' }],
    pixelsPerSecond: 50,
    tracks: [{ id: 't' }],
    trackHeights: new Map(),
    isTrackMovingMode: false,
    isQuantizeEnabled: false,
    bpm: 120,
    tempoMap,
    timeSignature: meter,
    ppqn: 480,
  });
  // 느린 구간의 4초는 한 마디(1920틱)다.
  assert.equal(result.partDropPositions[0].newStartTick, 5760);
});

test('split preview and split position snap to the tempo-aware beat', () => {
  const part = { id: 'p', trackId: 't', startTick: 3840, durationTicks: 3840, notes: [] };
  // 4초에서 시작하는 파트의 5.2초 지점은 5초 박자로 스냅된다.
  const params = { mouseX: 260, part, pixelsPerSecond: 50, timeSignature: meter, ppqn: 480, tempoMap, isQuantizeEnabled: true, bpm: 120 };
  assert.equal(calculateSplitPreviewX(params), 250);
  assert.equal(calculateSplitMeasure(260, part, 200, 4, 8, 50, meter, 480, tempoMap, true, 120), 0.25);
});

test('clip preview signature changes when a note is edited in place', () => {
  const notes = [{ note: 60, startTick: 0, durationTicks: 120 }, { note: 67, startTick: 480, durationTicks: 120 }];
  const before = summarizeClipNotes(notes);
  assert.deepEqual([before.min, before.max], [60, 67]);
  notes[1].startTick = 960;
  assert.notEqual(summarizeClipNotes(notes).signature, before.signature);
});

test('clip preview draws only the visible part of a long clip in stable steps', () => {
  // 120 BPM에서 16박(7680틱)은 8초다.
  const mapper = createPartTimeMapper([{ tick: 0, mpqn: 500000 }], meter, 480, 0);
  assert.deepEqual(visibleClipTicks(mapper, 480000, 10, 30, 480), { fromTick: 7680, toTick: 30720 });
  assert.deepEqual(visibleClipTicks(mapper, 480000, 11, 31, 480), { fromTick: 7680, toTick: 30720 });
  assert.deepEqual(visibleClipTicks(mapper, 1920, 0, 30, 480), { fromTick: 0, toTick: 1920 });
  assert.deepEqual(visibleClipTicks(mapper, 1920, 0, 0, 480), { fromTick: 0, toTick: 1920 });
});

test('lane lookup by pitch matches the lane list and rejects pitches outside it', () => {
  const lanes = calculateLanePositions();
  for (const lane of lanes) assert.equal(findLaneByPitch(lanes, lane.index), lane);
  for (const pitch of [-1, 128, 60.5]) assert.equal(findLaneByPitch(lanes, pitch), undefined);
});

test('the volume fader maps positions linearly and ends at the loudest playable volume', () => {
  assert.equal(faderPositionToVolume(0), 0);
  assert.equal(faderPositionToVolume(100), 100 / 120);
  assert.equal(faderPositionToVolume(101), 101 / 120);
  assert.equal(faderPositionToVolume(120), 1);
  for (let position = 0; position <= 120; position += 1) {
    assert.equal(volumeToFaderPosition(faderPositionToVolume(position)), position);
  }
  // 옛 파일의 1.0 초과 값은 들리는 그대로 맨 위에 표시한다.
  assert.equal(volumeToFaderPosition(400 / 120), 120);
  assert.equal(formatVolumeDb(400 / 120), '+1.6 dB');
  assert.equal(formatVolumeDb(0), '-∞ dB');
  assert.equal(formatVolumeDb(100 / 120), '0.0 dB');
  assert.equal(formatVolumeDb(101 / 120), '+0.1 dB');
  assert.equal(formatVolumeDb(99 / 120), '-0.1 dB');
  assert.equal(formatVolumeDb(1), '+1.6 dB');
});
