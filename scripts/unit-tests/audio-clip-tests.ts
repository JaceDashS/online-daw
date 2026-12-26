import assert from 'node:assert/strict';

import { AudioClipPlayer, type ClipOutput } from '../../src/core/audio/audioClipPlayer';
import { renderSlice, sourceRange } from '../../src/core/audio/clipRender';
import { BLOCK_FRAMES, MAX_BLOCKS, createSoundBlocks } from '../../src/core/audio/soundBlocks';
import { exportProjectToSmf } from '../../src/core/midi/MidiExporter';
import { planMidiMerge } from '../../src/core/midi/importPlan';
import { addSound, listSounds } from '../../src/core/sounds/soundStore';
import {
  clipEnvelope, readAudioClip, repairAudioClips, splitClip, trimClipEnd, trimClipStart,
} from '../../src/domain/audio/audioClips';
import { encodePcm16, readWavFormat, readWavFrames, wavHeader } from '../../src/domain/audio/wav';
import {
  clearClipboardForTests, copyParts, cutParts, duplicateParts, pasteParts, removeSelection,
} from '../../src/store/actions/clipboardActions';
import { findAudioClip, getAudioClips } from '../../src/store/actions/audioClipActions';
import { addTracksByUser, editAudioClips, editTimeSignature, removeTrackByUser } from '../../src/store/actions/userEdits';
import { addMidiPart, updateMidiPart } from '../../src/store/midiPartActions';
import { createInitialProject, getProject, setProject } from '../../src/store/projectState';
import { redoMidiPartLevel, undoMidiPartLevel } from '../../src/store/projectStore';
import { addPartLevelHistoryEntry, setFlushPendingHistoryCallback } from '../../src/store/history/partHistory';
import type { AudioClip, MidiPart, Project, ProjectAudioFile, Track } from '../../src/types/project';

let passed = 0;
let failed = 0;
async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL ${name}`);
    console.error(error);
  }
}

const audioTrack = (id: string): Track => ({
  id, name: id, kind: 'audio', instrument: 'audio', volume: 1, pan: 0, effects: [],
  solo: false, mute: false, mutedBySolo: false,
});
const clip = (id: string, over: Partial<AudioClip> = {}): AudioClip => ({
  id, trackId: 'audio-1', soundId: 'sound-1', startTick: 0, offsetSeconds: 0, durationSeconds: 1,
  gain: 1, fadeInSeconds: 0, fadeOutSeconds: 0, ...over,
});
const sound = (id: string, frames = 80000, sampleRate = 8000): ProjectAudioFile => ({
  id, file: `${id}.wav`, originalName: `${id}.wav`, sampleRate, channels: 1, frames, byteLength: 44 + frames * 2,
});
const part = (id: string, trackId: string): MidiPart => ({ id, trackId, startTick: 0, durationTicks: 480, notes: [] });

/** 120 BPM, 480 PPQN이므로 1초는 960 tick이다. */
function song(over: Partial<Project> = {}): Project {
  const base = createInitialProject();
  return {
    ...base, tracks: [...base.tracks, audioTrack('audio-1')], midiParts: [],
    audioFiles: [sound('sound-1')], ...over,
  };
}

function load(over: Partial<Project> = {}): void {
  clearClipboardForTests();
  setProject(song(over));
}

/** 프레임마다 값이 다른 8kHz 모노 WAV */
function wavBlob(frames: number, sampleRate: number, value: (frame: number) => number): Blob {
  const data = Float32Array.from({ length: frames }, (_, frame) => value(frame));
  return new Blob([wavHeader(frames, sampleRate, 1), encodePcm16([data], 0, frames)]);
}
const tone = (rate: number) => (frame: number) => 0.5 * Math.sin(2 * Math.PI * 220 * frame / rate);

await test('a clip entry is read, filled with defaults and refused when unreadable', () => {
  const read = readAudioClip({ id: 'a', trackId: 't', soundId: 's', startTick: 1.4, offsetSeconds: 0, durationSeconds: 2 });
  assert.deepEqual(read, clip('a', { trackId: 't', soundId: 's', startTick: 1, durationSeconds: 2 }));
  assert.equal(readAudioClip({ ...clip('a'), durationSeconds: 0 }), null);
  assert.equal(readAudioClip({ ...clip('a'), startTick: -1 }), null);
  assert.equal(readAudioClip(null), null);
  const long = readAudioClip(clip('a', { gain: 99, fadeInSeconds: 5, fadeOutSeconds: 5 }))!;
  assert.deepEqual([long.gain, long.fadeInSeconds, long.fadeOutSeconds], [4, 1, 0]);
});

await test('repair keeps clips of audio tracks and counts the rest', () => {
  const tracks = [audioTrack('audio-1'), { ...audioTrack('track-1'), kind: undefined }];
  const result = repairAudioClips(
    [clip('a'), clip('a'), clip('b', { trackId: 'track-1' }), clip('c', { trackId: 'gone' }), 5], tracks,
  );
  assert.deepEqual(result.clips.map(item => item.id), ['a']);
  assert.equal(result.dropped, 4);
  assert.deepEqual(repairAudioClips('nope', tracks), { clips: [], dropped: 1 });
});

await test('a damaged song opens with the unreadable audio left out', () => {
  load({
    audioClips: [clip('good'), { id: 'bad' } as AudioClip],
    midiParts: [part('p1', 'audio-1')],
  });
  assert.deepEqual(getAudioClips().map(item => item.id), ['good']);
  assert.equal(getProject().midiParts.length, 0);
  load({ midiParts: [part('p1', 'audio-1')] });
  const track = getProject().tracks[1];
  assert.deepEqual([track.kind, track.instrument, getProject().midiParts.length], [undefined, 'piano', 1]);
  load();
  assert.equal('audioClips' in getProject(), false);
});

await test('trimming and splitting keep the sound where it was', () => {
  const project = song();
  const source = clip('a', { startTick: 960, offsetSeconds: 2, durationSeconds: 4 });
  const later = trimClipStart(project, source, 0.5);
  assert.deepEqual([later.startTick, later.offsetSeconds, later.durationSeconds], [1440, 2.5, 3.5]);
  const earlier = trimClipStart(project, source, -5);
  assert.deepEqual([earlier.startTick, earlier.offsetSeconds, earlier.durationSeconds], [0, 1, 5]);
  assert.equal(trimClipEnd(source, sound('sound-1'), 100).durationSeconds, 8);
  const [left, right] = splitClip(project, source, 1920, 'b')!;
  assert.deepEqual([left.durationSeconds, right.startTick, right.offsetSeconds, right.durationSeconds], [1, 1920, 3, 3]);
  assert.equal(splitClip(project, source, 960, 'b'), null);
});

await test('the envelope applies gain, fades and short fades at cuts', () => {
  const envelope = clipEnvelope(clip('a', { gain: 2, fadeInSeconds: 0.5, offsetSeconds: 1 }));
  assert.equal(envelope(0), 0);
  assert.equal(envelope(0.25), 1);
  assert.equal(envelope(0.75), 2);
  assert.equal(envelope(1), 0);
});

await test('WAV frames are read by range and a truncated file keeps what it has', async () => {
  const blob = wavBlob(1000, 8000, frame => (frame % 100) / 100);
  const format = (await readWavFormat(blob))!;
  assert.deepEqual([format.encoding, format.sampleRate, format.channels, format.frames], ['pcm16', 8000, 1, 1000]);
  const [data] = await readWavFrames(blob, format, 250, 4);
  assert.deepEqual([...data].map(value => Math.round(value * 100)), [50, 51, 52, 53]);
  assert.equal((await readWavFormat(blob.slice(0, 44 + 100)))!.frames, 50);
  assert.equal(await readWavFormat(new Blob(['not a sound file at all'])), null);
});

await test('slices join into the same samples as one render, also across sample rates', () => {
  for (const [sourceRate, outputRate] of [[48000, 48000], [44100, 48000], [96000, 44100]]) {
    const source = [Float32Array.from({ length: sourceRate }, (_, frame) => tone(sourceRate)(frame))];
    const render = (first: number, count: number) => {
      const request = { first, count, offsetFrames: 100, sourceRate, outputRate };
      const range = sourceRange(request);
      // 조각마다 필요한 만큼만 잘라 넘긴다.
      const from = Math.max(0, range.from);
      return renderSlice([source[0].subarray(from, range.to)], from, request, () => 1)[0];
    };
    const whole = render(0, 12000);
    const joined = new Float32Array(12000);
    for (let at = 0; at < 12000; at += 997) joined.set(render(at, Math.min(997, 12000 - at)), at);
    assert.deepEqual(joined, whole, `${sourceRate} to ${outputRate}`);
    // 음정이 유지되는지 원래 신호와 비교한다.
    for (let at = 1000; at < 11000; at += 1234) {
      const expected = 0.5 * Math.sin(2 * Math.PI * 220 * (100 / sourceRate + at / outputRate));
      assert.ok(Math.abs(whole[at] - expected) < 0.01, `${sourceRate} to ${outputRate} at ${at}`);
    }
  }
});

await test('sound blocks cross block edges, stay bounded and do not spin on a missing sound', async () => {
  const frames = BLOCK_FRAMES * (MAX_BLOCKS + 8);
  const blob = wavBlob(frames, 8000, frame => (frame % 1000) / 1000);
  let opened = 0;
  const blocks = createSoundBlocks(async id => { opened++; return id === 'long' ? blob : null; });
  let loads = 0;
  blocks.onLoad(() => {
    loads++;
    blocks.describe('missing');
  });
  blocks.describe('missing');
  await blocks.settled();
  assert.deepEqual([opened, loads], [1, 0]);
  const read = async (from: number, to: number) => {
    for (;;) {
      const data = blocks.read('long', from, to);
      if (data) return data[0];
      await blocks.settled();
    }
  };
  const across = await read(BLOCK_FRAMES - 2, BLOCK_FRAMES + 2);
  assert.deepEqual([...across].map(value => Math.round(value * 1000)),
    [-2, -1, 0, 1].map(step => (BLOCK_FRAMES + step) % 1000));
  for (let index = 0; index < MAX_BLOCKS + 8; index++) await read(index * BLOCK_FRAMES, index * BLOCK_FRAMES + 10);
  assert.equal(blocks.size(), MAX_BLOCKS);
});

/** 예약한 소리를 프레임 위치대로 더해 두는 가짜 출력 */
function fakeOutput(sampleRate: number, seconds: number) {
  const mix = new Float32Array(Math.round(seconds * sampleRate));
  const voices: Array<{ from: number; to: number; releasedAt: number | null }> = [];
  const clock = { now: 0 };
  const output: ClipOutput = {
    sampleRate,
    now: () => clock.now,
    play(_track, channels, when) {
      const from = Math.round(when * sampleRate);
      assert.ok(when >= clock.now - 1e-9, `scheduled in the past: ${when} < ${clock.now}`);
      const voice = { from, to: from + channels[0].length, releasedAt: null as number | null };
      voices.push(voice);
      channels[0].forEach((value, i) => { if (from + i < mix.length) mix[from + i] += value; });
      return { release: at => { voice.releasedAt = at; } };
    },
  };
  return { output, mix, voices, clock };
}

async function playThrough(
  project: Project, data: Blob, options: {
    seconds: number; from?: number; loop?: { start: number; end: number } | null;
    change?: (now: number) => Project | null;
  },
) {
  const rate = 8000;
  const fake = fakeOutput(rate, options.seconds);
  const blocks = createSoundBlocks(async () => data);
  const player = new AudioClipPlayer(() => fake.output, blocks);
  const anchor = { timelineTime: options.from ?? 0, audioTime: 0.1 };
  let current = project;
  await player.prime(current, anchor.timelineTime);
  for (let now = 0; now < options.seconds; now += 0.05) {
    fake.clock.now = now;
    current = options.change?.(now) ?? current;
    player.update({ project: current, anchor, loop: options.loop ?? null, lookaheadSeconds: 0.75 });
    await blocks.settled();
  }
  return fake;
}

const level = (frame: number) => 0.25 + (frame % 64) / 256;
const expected = (frame: number) => Math.round(level(frame) * 32768) / 32768;

/** `at` 프레임부터 파일의 `from` 프레임이 `count`개 이어지는지 본다. */
function assertPlays(mix: Float32Array, at: number, from: number, count: number): void {
  for (let i = 0; i < count; i++) {
    if (Math.abs(mix[at + i] - expected(from + i)) > 1e-6) {
      assert.fail(`frame ${at + i}: ${mix[at + i]} instead of ${expected(from + i)}`);
    }
  }
}

await test('playback is exact to the sample from the anchor and across slices', async () => {
  const project = song({ audioClips: [clip('a', { startTick: 480, durationSeconds: 3 })] });
  const { mix } = await playThrough(project, wavBlob(80000, 8000, level), { seconds: 4 });
  // 기준점 0.1초 + 조각 시작 0.5초
  assert.ok(mix.subarray(0, 4800).every(value => value === 0));
  const fade = 24;
  assertPlays(mix, 4800, 0, 3 * 8000 - fade);
  assert.ok(mix.subarray(4800 + 24000).every(value => value === 0));
});

await test('seeking into the middle starts at that sample with a short fade', async () => {
  const project = song({ audioClips: [clip('a', { durationSeconds: 3 })] });
  const { mix } = await playThrough(project, wavBlob(80000, 8000, level), { seconds: 2, from: 1.25 });
  assert.equal(mix[800], 0);
  assertPlays(mix, 800 + 24, 10000 + 24, 8000);
});

await test('a count-in plays no clip', () => {
  // 예비 박 동안에는 기준점이 지금보다 뒤에 있습니다. 시작 위치에 걸친 조각도 그때부터 울립니다.
  const project = song({ audioClips: [clip('a', { durationSeconds: 3 })] });
  const fake = fakeOutput(8000, 8);
  const blocks = createSoundBlocks(async () => wavBlob(80000, 8000, level));
  const player = new AudioClipPlayer(() => fake.output, blocks);
  const schedule = { project, anchor: { timelineTime: 1, audioTime: 2.075 }, loop: null, lookaheadSeconds: 0.75 };
  return player.prime(project, 1).then(async () => {
    for (let now = 0; now < 3; now += 0.05) {
      fake.clock.now = now;
      player.update(schedule);
      await blocks.settled();
    }
    assert.ok(fake.voices.length > 0);
    assert.equal(Math.min(...fake.voices.map(voice => voice.from)), Math.round(2.075 * 8000));
  });
});

await test('a loop cuts at its end and repeats without gap over many passes', async () => {
  // 0.25초부터 2초까지인 조각을 0.5초~1.5초 구간에서 반복한다.
  const project = song({ audioClips: [clip('a', { startTick: 240, durationSeconds: 1.75 })] });
  const { mix } = await playThrough(project, wavBlob(80000, 8000, level), {
    seconds: 6, from: 0.5, loop: { start: 0.5, end: 1.5 },
  });
  for (let pass = 0; pass < 5; pass++) {
    const start = 800 + pass * 8000;
    // 각 회차는 파일의 0.25초 위치부터 1초이고, 끝 3ms만 줄어든다.
    assertPlays(mix, start + 24, 2000 + 24, 8000 - 48);
    assert.ok(Math.abs(mix[start + 7999]) < 0.05, `pass ${pass} ends softly`);
  }
});

await test('removing or changing a clip while playing releases what was scheduled', async () => {
  const project = song({ audioClips: [clip('a', { durationSeconds: 5 })] });
  const removed = { ...project, audioClips: [] };
  const fake = await playThrough(project, wavBlob(80000, 8000, level), {
    seconds: 3, change: now => now >= 1 ? removed : null,
  });
  const live = fake.voices.filter(voice => voice.to > 1.06 * 8000);
  assert.ok(live.length > 0);
  assert.ok(live.every(voice => voice.releasedAt !== null && voice.releasedAt <= 1.11));
  assert.ok(fake.voices.every(voice => voice.from < 1.1 * 8000 + 8000 * 2));
});

await test('a split sounds exactly like the unsplit clip until one half changes', async () => {
  // 조각 경계와 프레임이 맞지 않는 tick에서 나눈다. 파일 샘플레이트는 출력(8kHz)과 같은 것과 다른 것이다.
  for (const sourceRate of [8000, 11025]) {
    const data = wavBlob(sourceRate * 6, sourceRate, tone(sourceRate));
    const whole = clip('a', { startTick: 241, offsetSeconds: 0.5, durationSeconds: 3, fadeInSeconds: 0.2, fadeOutSeconds: 0.3 });
    const base = song({ audioFiles: [sound('sound-1', sourceRate * 6, sourceRate)], audioClips: [whole] });
    const [left, right] = splitClip(base, whole, 1001, 'b')!;
    const [middle, last] = splitClip(base, right, 2003, 'c')!;
    const render = async (audioClips: AudioClip[], change?: (now: number) => Project | null) =>
      (await playThrough({ ...base, audioClips }, data, { seconds: 4, change })).mix;
    const unsplit = await render([whole]);
    assert.deepEqual(await render([last, left, middle]), unsplit, `${sourceRate}`);
    // 재생 중에 나눠도 다시 예약하지 않는다.
    const split = { ...base, audioClips: [left, right] };
    assert.deepEqual(await render([whole], now => now > 0.5 ? split : null), unsplit, `${sourceRate} while playing`);
    // 한쪽을 옮기거나, 다듬거나, 음량을 바꾸면 자른 자리의 페이드가 돌아온다.
    const boundary = Math.round((0.1 + (1001 / 960)) * 8000);
    for (const changed of [
      { ...right, startTick: right.startTick + 1 }, trimClipStart(base, right, 0.001), { ...right, gain: 0.99 },
    ]) {
      const mix = await render([left, changed]);
      assert.ok(Math.abs(mix[boundary - 1]) < 0.05, `${sourceRate} keeps the cut fade: ${mix[boundary - 1]}`);
    }
  }
});

await test('adding, moving, splitting and deleting clips share the part undo order', () => {
  load();
  editAudioClips([{ before: null, after: clip('a', { durationSeconds: 4 }) }]);
  addMidiPart(part('p1', 'track-1'));
  editAudioClips([{ before: findAudioClip('a')!, after: { ...findAudioClip('a')!, startTick: 960 } }]);
  const [left, right] = splitClip(getProject(), findAudioClip('a')!, 1920, 'b')!;
  editAudioClips([{ before: findAudioClip('a')!, after: left }, { before: null, after: right }]);
  removeSelection(['a', 'b', 'p1']);
  assert.deepEqual([getAudioClips().length, getProject().midiParts.length], [0, 0]);
  undoMidiPartLevel();
  assert.deepEqual([getAudioClips().length, getProject().midiParts.length], [2, 1]);
  undoMidiPartLevel();
  assert.deepEqual(getAudioClips().map(item => [item.id, item.durationSeconds]), [['a', 4]]);
  undoMidiPartLevel();
  assert.equal(findAudioClip('a')!.startTick, 0);
  redoMidiPartLevel();
  redoMidiPartLevel();
  redoMidiPartLevel();
  assert.deepEqual([getAudioClips().length, getProject().midiParts.length], [0, 0]);
});

await test('a group does not swallow an edit whose history is still pending', () => {
  load({ audioClips: [clip('a')] });
  // 파트 끌기처럼 늦게 남는 기록
  addMidiPart(part('p1', 'track-1'));
  let pending: MidiPart | null = structuredClone(getProject().midiParts[0]);
  setFlushPendingHistoryCallback(() => {
    if (!pending) return;
    addPartLevelHistoryEntry({ type: 'updatePart', partId: 'p1', oldPart: pending, newPart: { startTick: 960 } });
    pending = null;
  });
  updateMidiPart('p1', { startTick: 960 }, true);
  removeSelection(['a', 'p1']);
  setFlushPendingHistoryCallback(null);
  undoMidiPartLevel();
  assert.deepEqual([getAudioClips().length, getProject().midiParts[0]?.startTick], [1, 960]);
  undoMidiPartLevel();
  assert.equal(getProject().midiParts[0]?.startTick, 0);
});

await test('drag values of one gesture are one step', () => {
  load({ audioClips: [clip('a')] });
  for (const gain of [0.9, 0.8, 0.5]) {
    editAudioClips([{ before: findAudioClip('a')!, after: { ...findAudioClip('a')!, gain } }], 'gain');
  }
  undoMidiPartLevel();
  assert.equal(findAudioClip('a')!.gain, 1);
});

await test('removing an audio track takes its clips and undo brings both back', () => {
  load({ audioClips: [clip('a')] });
  removeTrackByUser('audio-1');
  assert.equal(getAudioClips().length, 0);
  undoMidiPartLevel();
  const restored = getProject().tracks.find(track => track.kind === 'audio')!;
  assert.equal(findAudioClip('a')!.trackId, restored.id);
  redoMidiPartLevel();
  assert.equal(getAudioClips().length, 0);
});

await test('new tracks with clips are one step', () => {
  load();
  addTracksByUser([audioTrack('audio-2')], [], [clip('a', { trackId: 'audio-2' })]);
  assert.equal(getAudioClips().length, 1);
  undoMidiPartLevel();
  assert.deepEqual([getAudioClips().length, getProject().tracks.length], [0, 2]);
  redoMidiPartLevel();
  assert.equal(getAudioClips().length, 1);
});

await test('clips stay off instrument tracks and parts off audio tracks', () => {
  load({ audioClips: [clip('a')], midiParts: [part('p1', 'track-1')] });
  addMidiPart(part('p2', 'audio-1'));
  updateMidiPart('p1', { trackId: 'audio-1', startTick: 480 });
  assert.deepEqual(getProject().midiParts.map(item => [item.trackId, item.startTick]), [['track-1', 480]]);
  assert.equal(editAudioClips([{ before: findAudioClip('a')!, after: clip('a', { trackId: 'track-1' }) }]), false);
  assert.throws(() => planMidiMerge(song({ midiParts: [] }), getProject(), 2, true, 'x'), /audio track/);
});

await test('copy, cut, paste and duplicate handle parts and clips together', () => {
  load({ audioClips: [clip('a', { startTick: 960 })], midiParts: [part('p1', 'track-1')] });
  assert.equal(cutParts(['a', 'p1']), true);
  assert.deepEqual([getAudioClips().length, getProject().midiParts.length], [0, 0]);
  const pasted = pasteParts(1920, 'track-1');
  assert.equal(pasted.length, 2);
  assert.deepEqual([getProject().midiParts[0].startTick, getAudioClips()[0].startTick], [1920, 2880]);
  assert.equal(getAudioClips()[0].trackId, 'audio-1');
  undoMidiPartLevel();
  assert.deepEqual([getAudioClips().length, getProject().midiParts.length], [0, 0]);
  undoMidiPartLevel();
  assert.deepEqual([getAudioClips().length, getProject().midiParts.length], [1, 1]);
  duplicateParts(['a']);
  assert.deepEqual(getAudioClips().map(item => item.startTick), [960, 1920]);
  copyParts(['a']);
  load();
  assert.equal(pasteParts(0, null).length, 0);
});

await test('sounds stay in use while undo or the clipboard can bring them back', async () => {
  load({ audioFiles: undefined });
  const soundId = await addSound(wavBlob(8000, 8000, level), {
    originalName: 'take.wav', extension: 'wav', sampleRate: 8000, channels: 1, frames: 8000,
  });
  assert.equal(listSounds().length, 0);
  editAudioClips([{ before: null, after: clip('a', { soundId }) }]);
  assert.equal(listSounds().length, 1);
  removeSelection(['a']);
  assert.equal(listSounds().length, 1, 'undo can bring it back');
  load({ audioClips: [clip('a')] });
  copyParts(['a']);
  removeSelection(['a']);
  assert.equal(listSounds().length, 1);
});

await test('a meter change moves clip starts by measure and keeps their length', () => {
  load({ audioClips: [clip('a', { startTick: 1920 * 2, durationSeconds: 1.5 })] });
  editTimeSignature([3, 4]);
  assert.deepEqual([findAudioClip('a')!.startTick, findAudioClip('a')!.durationSeconds], [1440 * 2, 1.5]);
  undoMidiPartLevel();
  assert.equal(findAudioClip('a')!.startTick, 3840);
});

await test('MIDI export leaves audio tracks out', () => {
  load({ audioClips: [clip('a')] });
  assert.equal(exportProjectToSmf(getProject()).tracks.length, 2);
});

await test('an audio track takes no channel and an import scales bends past it', () => {
  const [first] = createInitialProject().tracks;
  const second: Track = { ...first, id: 'track-2' };
  load({
    tracks: [audioTrack('audio-1'), first, second],
    midiParts: ['track-1', 'track-2'].map((trackId, index) => ({
      ...part(`p${index}`, trackId), notes: [{ id: `n${index}`, note: 60, velocity: 100, startTick: 0, durationTicks: 120 }],
    })),
  });
  const events = exportProjectToSmf(getProject()).tracks.slice(1).flatMap(track => track.events);
  const channels = new Set(events.flatMap(event => event.channel === undefined ? [] : [event.channel]));
  assert.deepEqual([...channels].sort(), [0, 1]);

  const source = song({ tracks: [{ ...first, id: 'in' }], midiParts: [
    { ...part('s', 'in'), pitchBends: [{ tick: 240, value: 12000 }] },
  ] });
  source.timing = { ...source.timing!, ppqn: 240 };
  load({ tracks: [audioTrack('audio-1'), first] });
  const plan = planMidiMerge(source, getProject(), 1, false, 'x');
  assert.deepEqual([plan.parts[0].trackId, plan.parts[0].pitchBends![0].tick], ['track-1', 480]);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
