import assert from 'node:assert/strict';
import {
  calculateBarPart,
  calculateMeasureMarkersInRange,
  calculatePartDropPosition,
  calculateSplitMeasure,
  calculateSplitPreviewX,
  calculateTotalWidth,
} from '../../src/components/EventDisplay/EventDisplayCalculations';
import { summarizeClipNotes, visibleClipTicks } from '../../src/components/EventDisplay/clipThumbnail';
import { createPartTimeMapper } from '../../src/domain/timing/partTimeMapper';
import { createArrangementGrid } from '../../src/components/EventDisplay/arrangementGrid';
import { calculateLanePositions, findLaneByPitch, findResizeHandle, initialScrollTop, pencilNoteRange, dragVelocities } from '../../src/components/MidiEditor/MidiEditorCalculations';
import { faderPositionToVolume, formatVolumeDb, volumeToFaderPosition } from '../../src/utils/volumeFader';
import { DRUM_NOTES, getDrumKeyName } from '../../src/components/MidiEditor/drumKeyNames';
import { noteLengthTicks } from '../../src/store/noteToolStore';
import { MAX_TRACKS, selectImportTracks } from '../../src/core/midi/importPlan';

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

// 노트 번호를 왼쪽 좌표, durationTicks를 폭으로 읽는다.
const handleAt = (x: number, spans: Array<[number, number]>, selected: number[] = [], y = 5) => {
  const notes = spans.map(([left, width]) => ({ note: left, startTick: 0, durationTicks: width }));
  const handle = findResizeHandle(x, y, notes, new Set(selected),
    note => ({ left: note.note, top: 0, width: note.durationTicks, height: 10 }));
  return handle && `${handle.index} ${handle.side}`;
};

test('the middle of a narrow note stays free and both ends resize it', () => {
  for (const width of [2, 5, 8, 12, 40]) {
    const at = (x: number) => handleAt(x, [[100, width]]);
    const inner = Math.min(4, width / 4);
    assert.equal(at(100 + width / 2), null);
    assert.equal(at(100 + inner + 0.01), null);
    assert.equal(at(100 + width - inner - 0.01), null);
    for (const x of [96, 100, 100 + inner]) assert.equal(at(x), '0 left');
    for (const x of [100 + width - inner, 100 + width, 104 + width]) assert.equal(at(x), '0 right');
    for (const x of [95.9, 104.1 + width]) assert.equal(at(x), null);
  }
  assert.equal(handleAt(96, [[100, 40]], [], 11), null);
});

test('an outer resize handle does not take a press inside a neighbour', () => {
  for (const width of [5, 40]) {
    const touching: Array<[number, number]> = [[100, width], [100 + width, width]];
    const edge = 100 + width;
    assert.equal(handleAt(edge - 1, touching), '0 right');
    assert.equal(handleAt(edge + 1, touching), '1 left');
    // 선택이 있으면 선택된 노트만 조절하므로 이웃의 안쪽은 선택으로 넘어간다.
    assert.equal(handleAt(edge + 1, touching, [0]), null);
    assert.equal(handleAt(edge - 1, touching, [1]), null);
  }
  // 1px 틈은 바깥 핸들이 계속 받는다.
  assert.equal(handleAt(140.5, [[100, 40], [141, 40]]), '0 right');
  assert.equal(handleAt(140.5, [[100, 40], [141, 40]], [1]), '1 left');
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

test('a new part fills whole bars and never overlaps another part', () => {
  const bar = 1920;
  const parts = [{ startTick: 2880, durationTicks: 1920 }];
  assert.deepEqual(calculateBarPart(100, 100, bar, []), { startTick: 0, durationTicks: bar });
  assert.deepEqual(calculateBarPart(2000, 2000, bar, parts), { startTick: 1920, durationTicks: 960 });
  assert.deepEqual(calculateBarPart(5000, 5000, bar, parts), { startTick: 4800, durationTicks: 960 });
  assert.deepEqual(calculateBarPart(100, 7000, bar, parts), { startTick: 0, durationTicks: 2880 });
  assert.equal(calculateBarPart(3000, 3000, bar, parts), null);
  assert.deepEqual(calculateBarPart(8000, 100, bar, []), { startTick: 0, durationTicks: 5 * bar });
});

test('the pencil snaps to the chosen length and a drag sets the length', () => {
  const mapper = createPartTimeMapper([{ tick: 0, mpqn: 500000 }], meter, 480, 0);
  const options = { lengthTicks: 120, ppqn: 480, quantize: true };
  // 120 BPM에서 0.3초는 288 tick이다.
  assert.deepEqual(pencilNoteRange(mapper, 0.3, null, options), { startTick: 240, durationTicks: 120 });
  assert.deepEqual(pencilNoteRange(mapper, 0.3, 0.8, options), { startTick: 240, durationTicks: 600 });
  assert.deepEqual(pencilNoteRange(mapper, 0.3, 0, options), { startTick: 240, durationTicks: 120 });
  assert.deepEqual(pencilNoteRange(mapper, 0.3, null, { ...options, quantize: false }), { startTick: 288, durationTicks: 120 });
});

test('the last used note length follows the notes the user touched', () => {
  assert.equal(noteLengthTicks({ noteLength: '1/16', lastQuarters: 2 }, 960), 240);
  assert.equal(noteLengthTicks({ noteLength: 'last', lastQuarters: 2 }, 960), 1920);
});

test('the piano roll opens at the notes, the drum range or C4', () => {
  const content = 1280;
  const view = 300;
  const centerOf = (pitch: number) => (127 - pitch + 0.5) * content / 128;
  const near = (top: number, pitch: number) => assert.ok(Math.abs(top + view / 2 - centerOf(pitch)) < 8, `${top}`);
  near(initialScrollTop([], null, content, view), 60);
  near(initialScrollTop([40, 44], null, content, view), 42);
  // 드럼 범위가 화면보다 크면 킥이 보이도록 아래쪽에 맞춘다.
  const drums = initialScrollTop([], [35, 81], content, view);
  assert.ok(drums + view >= centerOf(35) && drums < centerOf(36));
  assert.equal(initialScrollTop([127], null, content, view), 0);
});

test('drum keys are named after the sample they really play', () => {
  for (const note of DRUM_NOTES) assert.ok(getDrumKeyName(note), `${note}`);
  assert.deepEqual([36, 38, 42].map(getDrumKeyName), ['Kick', 'Snare', 'Closed Hat']);
  assert.equal(getDrumKeyName(20), null);
});

test('only the chosen tracks of a large file are imported', () => {
  const tracks = Array.from({ length: MAX_TRACKS + 2 }, (_, index) => ({ id: `t${index}` }));
  const source = {
    tracks,
    midiParts: tracks.map(track => ({ id: `p-${track.id}`, trackId: track.id })),
  } as unknown as Parameters<typeof selectImportTracks>[0];
  const picked = selectImportTracks(source, new Set(['t1', 't11']));
  assert.deepEqual(picked.tracks.map(track => track.id), ['t1', 't11']);
  assert.deepEqual(picked.midiParts.map(part => part.id), ['p-t1', 'p-t11']);
});

test('a velocity drag moves every note by the same amount within 1 to 127 and keeps the relations', () => {
  const originals = new Map([[0, 120], [1, 60], [2, 5]]);
  assert.deepEqual([...dragVelocities(originals, 20).values()], [127, 80, 25]);
  assert.deepEqual([...dragVelocities(originals, -80).values()], [40, 1, 1]);
  // 한계에 걸린 뒤에도 처음 값에서 다시 계산하므로 차이가 되살아난다.
  assert.deepEqual([...dragVelocities(originals, 0).values()], [120, 60, 5]);
  assert.deepEqual([...dragVelocities(originals, -4).values()], [116, 56, 1]);
});
