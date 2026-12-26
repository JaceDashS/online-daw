/**
 * 다른 프로그램의 MIDI 파일을 불러와 다시 내보낼 때 program, 볼륨, 팬, 피치 벤드가 남는지 확인합니다.
 * 입력은 손으로 만든 바이트 배열입니다.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importMidiFileToProject, parseSmfFromBinary } from '../../src/core/midi/MidiParser';
import { exportProjectToMidiFile } from '../../src/core/midi/MidiExporter';
import { planMidiMerge, selectImportTracks } from '../../src/core/midi/importPlan';
import { cc10ToPan, cc7ToVolume, panToCc10, volumeToCc7 } from '../../src/core/midi/channelSetup';
import { INSTRUMENTS, instrumentForGmProgram } from '../../src/core/audio/instruments';
import { describeMidiProgram } from '../../src/core/midi/describeMidiProgram';
import { buildPlaybackEvents } from '../../src/core/audio/buildPlaybackEvents';
import { fromRecoveryRecords, toRecoveryRecords } from '../../src/core/recovery/recoveryRecords';
import {
  cloneMidiPart, cloneMultipleMidiParts, getProject, mergeMidiParts, redoMidiPartLevel, setProject, splitMidiPart,
  trimMidiPartStart, undoMidiPartLevel, updateMidiPart, updateTimeSignature,
} from '../../src/store/projectStore';
import { copyParts, duplicateParts, pasteParts } from '../../src/store/actions/clipboardActions';
import { editTrack, setEditPointer } from '../../src/store/actions/userEdits';
import { resetAllHistoriesForTests } from '../../src/store/history/history';

/** [delta, status, data...] 목록으로 트랙 하나인 SMF를 만듭니다. delta는 16383 이하입니다. */
function smf(...tracks: number[][][]): Uint8Array {
  const chunks = tracks.map(events => {
    const body = events.flatMap(([delta, ...bytes]) => [
      ...(delta > 127 ? [0x80 | (delta >> 7), delta & 0x7f] : [delta]), ...bytes,
    ]);
    body.push(0, 0xff, 0x2f, 0);
    return [0x4d, 0x54, 0x72, 0x6b, 0, 0, body.length >> 8, body.length & 0xff, ...body];
  });
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, 1, 0xe0, ...chunks.flat()]);
}

/** 채널 메시지를 [tick, status, data...]로 읽습니다. */
function messages(data: Uint8Array): number[][] {
  return parseSmfFromBinary(data).tracks.flatMap(track => {
    let tick = 0;
    return track.events.flatMap(event => {
      tick += event.deltaTime;
      const channel = event.channel ?? 0;
      if (event.type === 'ProgramChange') return [[tick, 0xc0 | channel, event.program!]];
      if (event.type === 'ControlChange') return [[tick, 0xb0 | channel, event.controller!, event.value!]];
      if (event.type === 'PitchBend') return [[tick, 0xe0 | channel, event.value! & 0x7f, event.value! >> 7]];
      return [];
    });
  });
}

const violin = smf([
  [0, 0xb2, 0, 1], [0, 0xb2, 32, 3], [0, 0xc2, 40], [0, 0xb2, 7, 90], [0, 0xb2, 10, 20],
  [0, 0xb2, 11, 110], [0, 0xb2, 1, 5], [0, 0xb2, 101, 0], [0, 0xb2, 100, 0], [0, 0xb2, 6, 12],
  [480, 0x92, 60, 100], [120, 0xe2, 0x01, 0x50], [120, 0xb2, 7, 50], [0, 0x7f, 0x7f], [240, 0x82, 60, 0],
]);

test('program, bank, volume, pan, controllers and pitch bend survive two round trips', () => {
  const project = importMidiFileToProject(violin);
  const [track] = project.tracks;
  assert.equal(track.volume, 90 / 120);
  assert.equal(track.pan, (20 - 64) / 64);
  const first = exportProjectToMidiFile(project);
  const expected = [
    [0, 0xb2, 0, 1], [0, 0xb2, 32, 3], [0, 0xc2, 40], [0, 0xb2, 7, 90], [0, 0xb2, 10, 20],
    [0, 0xb2, 11, 110], [0, 0xb2, 1, 5], [0, 0xb2, 101, 0], [0, 0xb2, 100, 0], [0, 0xb2, 6, 12],
    [600, 0xe2, 0x01, 0x50], [720, 0xb2, 7, 50], [720, 0xb2, 127, 127],
  ];
  assert.deepEqual(messages(first), expected);
  assert.deepEqual(exportProjectToMidiFile(importMidiFileToProject(first)), first);
});

const load = (data: Uint8Array) => {
  setProject(importMidiFileToProject(data), true);
  resetAllHistoriesForTests();
  return getProject();
};
const exported = () => messages(exportProjectToMidiFile(getProject()));
const starting = (status: number, list = exported()) => list.filter(message => message[1] === status);

/** program이 있는 채널 0의 두 음. 벤드는 tick 240에 올리고 1200에 내립니다. */
const bent = smf([
  [0, 0xc0, 40], [0, 0x90, 60, 100], [240, 0xe0, 0, 96], [720, 0x80, 60, 0], [0, 0x90, 62, 100],
  [240, 0xe0, 0, 64], [240, 0x80, 62, 0],
]);
const bendsOf = () => getProject().midiParts.flatMap(part =>
  (part.pitchBends ?? []).map(bend => [part.startTick + bend.tick, bend.value])).sort((a, b) => a[0] - b[0]);

test('CC7 and CC10 map to the sliders and back for every value', () => {
  for (let cc = 0; cc < 128; cc++) {
    assert.equal(volumeToCc7(cc7ToVolume(cc)), cc);
    assert.equal(panToCc10(cc10ToPan(cc)), cc);
  }
  assert.deepEqual([cc7ToVolume(100), cc10ToPan(0), cc10ToPan(64), cc10ToPan(127)], [100 / 120, -1, 0, 1]);
});

test('a fade in from CC7 zero is not imported as a silent track', () => {
  const fade = smf([
    [0, 0xb0, 7, 0], [480, 0x90, 60, 100], [120, 0xb0, 7, 64], [120, 0xb0, 7, 96], [240, 0x80, 60, 0],
  ]);
  const project = importMidiFileToProject(fade);
  assert.equal(project.tracks[0].volume, 96 / 120);
  const first = exportProjectToMidiFile(project);
  const volumes = messages(first).filter(([, status, controller]) => status === 0xb0 && controller === 7);
  assert.deepEqual(volumes.map(([tick, , , value]) => [tick, value]), [[0, 96], [0, 0], [600, 64], [720, 96]]);
  assert.deepEqual(exportProjectToMidiFile(importMidiFileToProject(first)), first);

  const silent = importMidiFileToProject(smf([[0, 0xb0, 7, 0], [0, 0x90, 60, 100], [240, 0x80, 60, 0]]));
  assert.equal(silent.tracks[0].volume, 0, 'a track that stays at zero keeps it');
});

test('different channel mixes of one track are kept until the slider moves', () => {
  const file = smf([
    [0, 0xb0, 7, 80], [0, 0xb1, 7, 30], [0, 0xb1, 10, 0], [0, 0xc0, 0], [0, 0xc1, 48],
    [0, 0x90, 60, 100], [10, 0x91, 67, 100], [480, 0x80, 60, 0], [0, 0x81, 67, 0],
  ]);
  const { tracks: [track] } = load(file);
  assert.equal(track.volume, 80 / 120);
  assert.deepEqual([starting(0xb0), starting(0xb1)], [[[0, 0xb0, 7, 80], [0, 0xb0, 10, 64]], [[0, 0xb1, 7, 30], [0, 0xb1, 10, 0]]]);
  assert.deepEqual([starting(0xc0), starting(0xc1)], [[[0, 0xc0, 0]], [[0, 0xc1, 48]]]);
  editTrack(track.id, { volume: 60 / 120 });
  assert.deepEqual(exported().filter(m => m[2] === 7).map(m => m[3]), [60, 60]);
  assert.deepEqual(exported().filter(m => m[2] === 10).map(m => m[3]), [64, 0]);
});

test('choosing an instrument drops the program and undo brings it back', () => {
  const { tracks: [track] } = load(violin);
  assert.match(describeMidiProgram(track)!, /Violin.*Strings/);
  editTrack(track.id, { instrument: 'bass' });
  setEditPointer(false);
  editTrack(track.id, { instrument: 'piano' });
  assert.equal(describeMidiProgram(getProject().tracks[0]), undefined);
  assert.deepEqual(starting(0xc2), [[0, 0xc2, 0]]);
  assert.equal(exported().some(m => m[2] === 32), false);
  undoMidiPartLevel();
  undoMidiPartLevel();
  assert.deepEqual(starting(0xc2), [[0, 0xc2, 40]]);
  redoMidiPartLevel();
  assert.deepEqual(starting(0xc2), [[0, 0xc2, 33]]);
});

test('split, merge, move, trim, copies and meter changes keep bends with their notes', () => {
  load(bent);
  const original = [[240, 12288], [1200, 8192]];
  assert.deepEqual(bendsOf(), original);
  const [part] = getProject().midiParts;
  const { firstPartId, secondPartId } = splitMidiPart(part.id, 0.25)!;
  assert.deepEqual(bendsOf(), [[240, 12288], [480, 8192], [480, 12288], [1200, 8192]]);
  updateMidiPart(secondPartId, { startTick: 1920 });
  assert.deepEqual(bendsOf().slice(2), [[1920, 12288], [2640, 8192]]);
  undoMidiPartLevel();
  trimMidiPartStart(secondPartId, 960, 480);
  assert.deepEqual(bendsOf().slice(2), [[480, 12288], [1200, 8192]]);
  undoMidiPartLevel();
  assert.deepEqual(bendsOf().slice(2), [[480, 12288], [1200, 8192]]);
  mergeMidiParts([firstPartId, secondPartId]);
  assert.equal(bendsOf().length, 4);
  undoMidiPartLevel();
  undoMidiPartLevel();
  assert.deepEqual(bendsOf(), original);
  redoMidiPartLevel();
  undoMidiPartLevel();

  const [whole] = getProject().midiParts;
  duplicateParts([whole.id]);
  copyParts([whole.id]);
  pasteParts(4800, whole.trackId);
  cloneMultipleMidiParts([{ partId: whole.id, newMeasureStart: 4 }]);
  cloneMidiPart(whole.id, 5);
  assert.equal(bendsOf().length, 10);
  for (const copy of getProject().midiParts) assert.equal(copy.pitchBends!.length, 2);

  load(bent);
  updateTimeSignature([4, 8]);
  assert.deepEqual(bendsOf(), [[120, 12288], [600, 8192]]);
});

test('a range export restores the bend and controller state at its start and releases it', () => {
  load(smf([
    [0, 0x90, 60, 100], [100, 0xb0, 101, 0], [0, 0xb0, 100, 0], [0, 0xb0, 6, 7], [0, 0xb0, 11, 70],
    [0, 0xe0, 0, 96], [860, 0x80, 60, 0], [0, 0x90, 62, 100], [480, 0x80, 62, 0], [480, 0xe0, 0, 64],
  ]));
  const range = messages(exportProjectToMidiFile(getProject(), 960, 1440));
  assert.deepEqual(range.filter(m => m[1] === 0xe0), [[960, 0xe0, 0, 96], [1920, 0xe0, 0, 64]]);
  assert.deepEqual(range.filter(m => m[2] === 11), [[960, 0xb0, 11, 70]]);
  assert.deepEqual(range.filter(m => m[2] === 6), [[100, 0xb0, 6, 7]]);
});

test('merged and multi track imports keep bends, programs and mixes', () => {
  const source = importMidiFileToProject(bent);
  source.timing!.ppqn = 960;
  const destination = importMidiFileToProject(violin);
  const plan = planMidiMerge(source, destination, 2, false, 'x');
  assert.deepEqual(plan.tracks[0].midiProgram, source.tracks[0].midiProgram);
  assert.deepEqual(plan.parts[0].pitchBends!.map(bend => bend.tick), [120, 600]);
  const two = smf(
    [[0, 0xc0, 40], [0, 0xb0, 7, 10], [0, 0x90, 60, 100], [480, 0x80, 60, 0]],
    [[0, 0xc0, 56], [0, 0xb0, 7, 20], [0, 0x90, 64, 100], [480, 0x80, 64, 0]],
  );
  const picked = importMidiFileToProject(two);
  setProject(selectImportTracks(picked, new Set([picked.tracks[1].id])), true);
  assert.deepEqual(exported().slice(0, 3), [[0, 0xc0, 56], [0, 0xb0, 7, 20], [0, 0xb0, 10, 64]]);
  // 같은 원래 채널이라도 설정이 다른 트랙은 다른 채널로 나눕니다.
  load(two);
  const first = exportProjectToMidiFile(getProject());
  assert.deepEqual(messages(first).filter(m => m[2] === 7), [[0, 0xb0, 7, 10], [0, 0xb1, 7, 20]]);
  assert.deepEqual(exportProjectToMidiFile(importMidiFileToProject(first)), first);
});

test('playback events follow the bend, its RPN range and edits of the part position', () => {
  const project = importMidiFileToProject(bent);
  const [held, second] = buildPlaybackEvents(project);
  assert.deepEqual(held.bend, [{ offset: 0, cents: 0 }, { offset: 0.25, cents: 100 }, { offset: 1.25, cents: 0 }]);
  // 벤드가 걸린 채 시작하는 음은 처음부터 그 음정입니다.
  assert.deepEqual(second.bend, [{ offset: 0, cents: 100 }, { offset: 0.25, cents: 0 }]);
  const [ranged] = buildPlaybackEvents(importMidiFileToProject(violin));
  assert.equal(ranged.bend![1].cents, (0x2801 - 8192) / 8192 * 1200);
  assert.equal(buildPlaybackEvents(importMidiFileToProject(smf([[0, 0x90, 60, 100], [480, 0x80, 60, 0]])))[0].bend, undefined);
});

test('damaged new values are ignored and old projects export as before', () => {
  const project = load(smf([[0, 0x90, 60, 100], [480, 0x80, 60, 0]]));
  delete project.tracks[0].midiProgram;
  const clean = exportProjectToMidiFile(project);
  const [part] = project.midiParts;
  for (const damaged of [{}, 'x', [null, { tick: 'a', value: 1 }, { tick: 0, value: 99999 }, { tick: 0, value: 1, channel: 16 }]]) {
    part.pitchBends = damaged as never;
    project.tracks[0].midiProgram = damaged as never;
    project.tracks[0].midiMix = damaged as never;
    assert.deepEqual(exportProjectToMidiFile(project), clean);
    assert.equal(buildPlaybackEvents(project)[0].bend, undefined);
    assert.equal(describeMidiProgram(project.tracks[0]), undefined);
  }
  project.tracks[0].midiProgram = { instrument: 'piano', channels: [null, { channel: 0, program: 300 }] as never };
  assert.deepEqual(exportProjectToMidiFile(project), clean);
});

test('a recovery copy keeps the bends', () => {
  const project = load(bent);
  const restored = fromRecoveryRecords(structuredClone(toRecoveryRecords(project, 'song', 0, 1))).project;
  assert.deepEqual(restored.midiParts[0].pitchBends, project.midiParts[0].pitchBends);
});

/** 음 하나와 그 앞의 program change만 있는 트랙입니다. */
const single = (program: number) => smf([[0, 0xc0, program], [0, 0x90, 60, 100], [240, 0x80, 60, 0]]);

test('the instrument table has one entry per ID and each GM program belongs to one instrument', () => {
  assert.equal(new Set(INSTRUMENTS.map(item => item.id)).size, INSTRUMENTS.length);
  const owners = new Map<number, string>();
  for (const { id, gmImport, gmProgram } of INSTRUMENTS) {
    for (const [from, to] of gmImport) {
      for (let program = from; program <= to; program++) {
        assert.equal(owners.get(program), undefined, `program ${program}`);
        owners.set(program, id);
      }
    }
    if (gmProgram !== undefined) assert.equal(instrumentForGmProgram(gmProgram), id);
  }
});

test('GM programs import as the closest instrument and unmatched ones as piano', () => {
  const expected: Array<[number, string]> = [
    [0, 'piano'], [3, 'piano'], [4, 'electric-piano'], [7, 'pluck'], [11, 'mallet'], [16, 'organ'], [23, 'organ'],
    [24, 'acoustic-guitar'], [26, 'electric-guitar'], [30, 'electric-guitar'], [32, 'bass'], [37, 'bass'],
    [38, 'synth-bass'], [39, 'synth-bass'], [40, 'strings'], [45, 'pluck'], [48, 'strings'], [52, 'choir'],
    [55, 'brass'], [56, 'brass'], [65, 'woodwind'], [73, 'woodwind'], [80, 'lead'], [88, 'pad'], [99, 'pad'],
    [105, 'pluck'], [110, 'strings'], [114, 'mallet'], [118, 'piano'], [127, 'piano'],
  ];
  for (const [program, instrument] of expected) {
    assert.equal(importMidiFileToProject(single(program)).tracks[0].instrument, instrument, `program ${program}`);
  }
  const sameFamily = smf([[0, 0xc0, 24], [0, 0xc1, 25], [0, 0x90, 60, 100], [0, 0x91, 64, 100], [240, 0x80, 60, 0], [0, 0x81, 64, 0]]);
  assert.equal(importMidiFileToProject(sameFamily).tracks[0].instrument, 'acoustic-guitar');
});

test('export writes the chosen instrument program and keeps an imported one', () => {
  for (const { id, gmProgram } of INSTRUMENTS) {
    if (gmProgram === undefined) continue;
    load(smf([[0, 0x90, 60, 100], [240, 0x80, 60, 0]]));
    editTrack(getProject().tracks[0].id, { instrument: id });
    assert.deepEqual(starting(0xc0), [[0, 0xc0, gmProgram]], id);
    assert.equal(importMidiFileToProject(exportProjectToMidiFile(getProject())).tracks[0].instrument, id);
  }
  load(single(30));
  assert.deepEqual(starting(0xc0), [[0, 0xc0, 30]]);
});

test('an unknown instrument ID is saved as it is and exports without a program', () => {
  load(smf([[0, 0x90, 60, 100], [240, 0x80, 60, 0]]));
  editTrack(getProject().tracks[0].id, { instrument: 'future-instrument' });
  const restored = JSON.parse(JSON.stringify(getProject()));
  setProject(restored, true);
  assert.equal(getProject().tracks[0].instrument, 'future-instrument');
  assert.deepEqual(starting(0xc0), []);
  assert.equal(buildPlaybackEvents(getProject()).length, 1);
});
