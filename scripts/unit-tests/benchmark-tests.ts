import assert from 'node:assert/strict';
import { createBenchProject, sampledOnsets, SONG_SECONDS } from '../benchmarks/project';
import { aggregate, droppedFrames, droppedNotes, parseDuration, percentile, summarizeSession, summarizeWindow, type WindowData } from '../benchmarks/stats';

function test(name: string, run: () => void): void {
  run();
  console.log(`✓ ${name}`);
}

test('the same options always build the same project', () => {
  const options = { tracks: 10, notes: 1000 };
  assert.deepEqual(createBenchProject(options), createBenchProject(options));
});

test('the note count is the total of all tracks and notes stay inside their parts', () => {
  const project = createBenchProject({ tracks: 50, notes: 10_001 });
  assert.equal(project.tracks.length, 50);
  assert.equal(project.midiParts.reduce((total, part) => total + part.notes.length, 0), 10_001);
  for (const part of project.midiParts) {
    for (const note of part.notes) assert.ok(note.startTick + note.durationTicks <= part.durationTicks);
  }
  const onsets = sampledOnsets(project);
  assert.ok(onsets.length > 0 && onsets[0] === 0 && onsets.at(-1)! < SONG_SECONDS);
});

test('percentiles interpolate and empty input has no value', () => {
  assert.equal(percentile([4, 1, 3, 2], 0.5), 2.5);
  assert.equal(percentile([], 0.5), null);
});

test('dropped frames count the refreshes a late frame skipped', () => {
  assert.equal(droppedFrames([16.7, 16.6, 33.4, 200], 16.7), 1 + 11);
});

test('dropped notes are onsets inside the scheduled range that never started', () => {
  assert.equal(droppedNotes([10, 10.5, 12], 10, [0, 0.5, 1, 1.5, 2, 9]), 2);
  assert.equal(droppedNotes([], 10, [0]), 0);
});

test('a window summary reports late sources and their lateness', () => {
  const data: WindowData = {
    name: 'w', from: 0, to: 1000, frames: [16, 16], leads: [700, -0.5, -40], anchor: null,
    sampledStarts: [], startedAt: [100, 400], renders: [], timerGaps: [50], visibility: ['visible'],
    longTasks: [60], peakActive: 2,
  };
  const metrics = summarizeWindow(data, 16);
  assert.equal(metrics.lateSources, 1);
  assert.equal(metrics.maxLatenessMs, 40);
  assert.equal(metrics.maxScheduleGapMs, 300);
  assert.equal('droppedSampledNotes' in metrics, false);
});

test('repeated runs report the median and the range', () => {
  assert.deepEqual(aggregate([{ a: 3 }, { a: 1 }, { a: 2 }, { a: null }]).a, { median: 2, min: 1, max: 3 });
});

test('durations accept seconds, minutes and hours', () => {
  assert.deepEqual(['90', '90s', '5m', '3h'].map(parseDuration), [90, 90, 300, 10800]);
  assert.throws(() => parseDuration('soon'));
});

test('late sources of pause and resume windows are counted apart from the steady ones', () => {
  const window_ = (from: number, leads: number[], startedAt: number[]): WindowData => ({
    name: 'session', from, to: from + 1000, frames: [16], leads, anchor: null, sampledStarts: [], startedAt,
    renders: [], timerGaps: [], visibility: [], longTasks: [], peakActive: 1,
  });
  const summary = summarizeSession(
    [window_(0, [700], [0, 50]), window_(3000, [-20], [3000, 3100])],
    [window_(1000, [-90, 700], [1500, 1501])],
    16,
  );
  assert.equal(summary.scheduledSources, 4);
  assert.equal(summary.lateSources, 1);
  assert.equal(summary.maxLatenessMs, 20);
  assert.equal(summary.resumeLateSources, 1);
  assert.equal(summary.resumeMaxLatenessMs, 90);
  assert.equal(summary.maxScheduleGapMs, 100);
});
