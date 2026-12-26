import { expect, type Page } from '@playwright/test';
import { wavBytes } from '../scripts/unit-tests/song-wav';
import { test, trackHeader } from './fixtures/sequencer';

const clips = (page: Page) => page.locator('[data-clip-id]');
const audioLanes = (page: Page) => page.locator('[data-lane-track-id]').filter({ has: page.locator('[data-clip-id]') });
const fileButton = (page: Page) => page.getByTitle('File operations');

async function openFileMenu(page: Page, entry: string): Promise<void> {
  await fileButton(page).hover();
  await page.getByRole('button', { name: entry, exact: true }).click();
  // 열린 메뉴가 트랙 목록을 가리지 않게 벗어납니다.
  await page.mouse.move(900, 600);
}

async function emptyProject(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await fileButton(page).hover();
  await page.locator('[data-new-project="empty"]').click();
  const confirm = page.getByRole('button', { name: 'Start new' });
  if (await confirm.isVisible()) await confirm.click();
  await expect(page.locator('[data-part-id]')).toHaveCount(0);
  await page.mouse.move(900, 600);
}

/** 120 BPM의 4초는 두 마디입니다. */
const wav = (name: string, seconds = 4) =>
  ({ name, mimeType: 'audio/wav', buffer: Buffer.from(wavBytes(8000 * seconds)) });

async function importFiles(page: Page, ...files: ReturnType<typeof wav>[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await openFileMenu(page, 'Import Audio');
  await (await chooser).setFiles(files);
}

async function dropFile(page: Page, lane: number, x: number, name: string): Promise<void> {
  await page.evaluate(([index, offset, fileName, bytes]) => {
    const target = document.querySelectorAll('[data-lane-track-id]')[index];
    const box = target.getBoundingClientRect();
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], fileName, { type: 'audio/wav' }));
    const at = { bubbles: true, cancelable: true, dataTransfer: data, clientX: box.left + offset, clientY: box.top + 20 };
    target.dispatchEvent(new DragEvent('dragover', at));
    target.dispatchEvent(new DragEvent('drop', at));
  }, [lane, x, name, [...wavBytes(8000)]] as const);
}

const box = async (page: Page, index = 0) => (await clips(page).nth(index).boundingBox())!;

async function drag(page: Page, from: { x: number; y: number }, dx: number, dy = 0): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
  await page.mouse.up();
}

const stored = (page: Page) => page.evaluate(async () => {
  const path = '/src/store/projectState.ts';
  const state = await import(/* @vite-ignore */ path);
  return structuredClone(state.getProject().audioClips ?? []) as Array<{
    trackId: string; startTick: number; offsetSeconds: number; durationSeconds: number; gain: number;
    fadeInSeconds: number; fadeOutSeconds: number;
  }>;
});

const undo = (page: Page) => page.keyboard.press('Control+z');

test('the plus button offers both kinds and an audio track replaces the instrument choice', async ({ page }) => {
  await emptyProject(page);
  await page.getByTitle('Add Track').click();
  await page.getByRole('button', { name: 'Audio', exact: true }).click();
  await expect(page.locator('[data-audio-track-row]')).toHaveCount(1);
  await expect(page.getByText('Drop an audio file here')).toBeVisible();
  const lane = page.locator('[data-lane-track-id]').nth(1);
  await lane.dblclick({ position: { x: 200, y: 30 } });
  await expect(page.locator('[data-part-id]')).toHaveCount(0);
  await page.getByTitle('Add Track').click();
  await page.getByRole('button', { name: 'Instrument', exact: true }).click();
  await expect(page.locator('[data-lane-track-id]')).toHaveCount(3);
});

test('import, move, trim, split, fade, gain and delete are each one undo step', async ({ page }) => {
  await emptyProject(page);
  await importFiles(page, wav('take.wav'));
  await expect(clips(page)).toHaveCount(1);
  await expect(clips(page).locator('[data-waveform]')).toBeVisible();
  await expect(page.locator('[data-audio-track-row]')).toContainText('Audio (1)');

  const start = await box(page);
  await drag(page, { x: start.x + start.width / 2, y: start.y + 8 }, start.width / 2);
  await expect.poll(async () => (await stored(page))[0].startTick).toBe(1920);
  await undo(page);
  await expect.poll(async () => (await stored(page))[0].startTick).toBe(0);

  // 오른쪽 끝을 줄였다가 다시 늘리면 소리가 그대로 돌아옵니다.
  await drag(page, { x: start.x + start.width - 1, y: start.y + 30 }, -start.width / 2);
  await expect.poll(async () => (await stored(page))[0].durationSeconds).toBeCloseTo(2, 1);
  const short = await box(page);
  await drag(page, { x: short.x + short.width - 1, y: short.y + 30 }, start.width);
  await expect.poll(async () => (await stored(page))[0].durationSeconds).toBeCloseTo(4, 5);

  await drag(page, { x: start.x + 1, y: start.y + 30 }, start.width / 4);
  await expect.poll(async () => (await stored(page))[0].offsetSeconds).toBeCloseTo(1, 1);
  await undo(page);
  await expect.poll(async () => (await stored(page))[0].offsetSeconds).toBe(0);

  await page.keyboard.down('Alt');
  await page.mouse.click(start.x + start.width / 2, start.y + 30);
  await page.keyboard.up('Alt');
  await expect(clips(page)).toHaveCount(2);
  await undo(page);
  await expect(clips(page)).toHaveCount(1);

  const fade = (await clips(page).locator('[data-clip-handle="fadeIn"]').boundingBox())!;
  await clips(page).hover();
  await drag(page, { x: fade.x + fade.width - 2, y: fade.y + 3 }, start.width / 4);
  await expect.poll(async () => (await stored(page))[0].fadeInSeconds).toBeCloseTo(1, 0);
  const gain = (await clips(page).locator('[data-clip-handle="gain"]').boundingBox())!;
  await drag(page, { x: gain.x + gain.width / 2, y: gain.y + 3 }, 0, 24);
  await expect.poll(async () => (await stored(page))[0].gain).toBeCloseTo(0.5, 1);
  await undo(page);
  await expect.poll(async () => (await stored(page))[0].gain).toBe(1);

  await clips(page).click({ position: { x: 60, y: 8 } });
  await page.keyboard.press('Delete');
  await expect(clips(page)).toHaveCount(0);
  await undo(page);
  await expect(clips(page)).toHaveCount(1);
  await clips(page).dblclick({ position: { x: 60, y: 8 } });
  await expect(page.locator('[data-note-grid], [role="status"]').filter({ hasText: 'MIDI editor' })).toHaveCount(0);
});

test('copy, paste, duplicate, box selection with MIDI parts and moving to another audio track', async ({ page }) => {
  await emptyProject(page);
  const lane = page.locator('[data-lane-track-id]').first();
  await lane.dblclick({ position: { x: 20, y: 30 } });
  await expect(page.locator('[data-part-id]')).toHaveCount(1);
  await importFiles(page, wav('one.wav', 2), wav('two.wav', 2));
  await expect(clips(page)).toHaveCount(2);

  const first = await box(page, 0);
  const second = await box(page, 1);
  await clips(page).nth(0).click({ position: { x: 30, y: 8 } });
  await page.keyboard.press('Control+d');
  await expect(clips(page)).toHaveCount(3);
  await undo(page);
  // 사본과 함께 선택도 사라졌으므로 다시 고릅니다.
  await clips(page).nth(0).click({ position: { x: 30, y: 8 } });
  await page.keyboard.press('Control+c');
  await clips(page).nth(1).click({ position: { x: 30, y: 8 } });
  await page.keyboard.press('Control+v');
  await expect(clips(page)).toHaveCount(3);
  await undo(page);

  // 빈 곳에서 끌어 파트와 두 조각을 함께 고릅니다.
  const part = (await page.locator('[data-part-id]').boundingBox())!;
  await drag(page, { x: second.x + second.width + 200, y: second.y + second.height - 4 },
    -(second.width + 180), part.y - (second.y + second.height - 8));
  await expect(page.locator('[data-clip-id][data-selected]')).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(clips(page)).toHaveCount(0);
  await expect(page.locator('[data-part-id]')).toHaveCount(0);
  await undo(page);
  await expect(clips(page)).toHaveCount(2);
  await expect(page.locator('[data-part-id]')).toHaveCount(1);

  await page.mouse.click(second.x + second.width + 300, second.y + 30);
  // 삭제를 되돌린 뒤의 저장 순서는 레인 순서와 다를 수 있으므로 트랙 ID로 비교합니다.
  const tracksOfClips = async () => (await stored(page)).map(clip => clip.trackId).sort();
  const before = await tracksOfClips();
  const lower = await audioLanes(page).nth(1).getAttribute('data-lane-track-id');
  await drag(page, { x: first.x + 40, y: first.y + 8 }, 0, second.y - first.y);
  await expect.poll(tracksOfClips).toEqual([lower, lower]);
  await expect(audioLanes(page)).toHaveCount(1);
  await undo(page);
  await expect(audioLanes(page)).toHaveCount(2);
  // 악기 트랙 위로는 옮겨지지 않습니다.
  await drag(page, { x: first.x + 40, y: first.y + 8 }, 0, part.y - first.y);
  expect(await tracksOfClips()).toEqual(before);
});

test('dropping onto an audio track places the clip there and elsewhere makes a track', async ({ page }) => {
  await emptyProject(page);
  await dropFile(page, 0, 0, 'first.wav');
  await expect(clips(page)).toHaveCount(1);
  await expect(page.locator('[data-lane-track-id]')).toHaveCount(2);
  await dropFile(page, 1, 400, 'second.wav');
  await expect(clips(page)).toHaveCount(2);
  await expect(page.locator('[data-lane-track-id]')).toHaveCount(2);
  expect((await stored(page)).map(clip => clip.startTick > 0)).toEqual([false, true]);
  await undo(page);
  await expect(clips(page)).toHaveCount(1);
});

test('a file dropped outside the arrangement does not make the browser leave the app', async ({ page }) => {
  await emptyProject(page);
  const results = await page.evaluate(() => ['button[title="File operations"]', '[data-track-id]', 'body'].map(selector => {
    const target = document.querySelector(selector)!;
    const data = new DataTransfer();
    data.items.add(new File(['x'], 'a.wav', { type: 'audio/wav' }));
    const fire = (type: string) => {
      const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    return [fire('dragover'), fire('drop')];
  }));
  expect(results).toEqual([[true, true], [true, true], [true, true]]);
  await expect(clips(page)).toHaveCount(0);
  await expect(page.locator('[data-lane-track-id]')).toHaveCount(1);
});

test('a file that cannot be decoded is reported and nothing is added', async ({ page }) => {
  await emptyProject(page);
  await importFiles(page, { name: 'broken.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not audio') });
  await expect(page.getByText('broken.mp3 could not be decoded.', { exact: false })).toBeVisible();
  await expect(page.locator('[data-lane-track-id]')).toHaveCount(1);
});

test('a clip survives saving to a folder and opening it again, and a lost sound is marked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      showDirectoryPicker: async () => {
        const root = await navigator.storage.getDirectory();
        const state = window as unknown as { __pick?: string[] };
        let folder = root;
        for (const name of state.__pick ?? ['picked']) folder = await folder.getDirectoryHandle(name, { create: true });
        return folder;
      },
    });
  });
  await emptyProject(page);
  await importFiles(page, wav('take.wav'));
  await expect(clips(page)).toHaveCount(1);
  await page.keyboard.press('Control+s');
  await page.getByLabel('Project Name:').fill('Voice');
  await page.getByRole('dialog', { name: 'Save Project' }).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved to folder “Voice”.')).toBeVisible();

  const open = async () => {
    await fileButton(page).hover();
    await page.locator('[data-new-project="empty"]').click();
    const confirm = page.getByRole('button', { name: 'Start new' });
    if (await confirm.isVisible()) await confirm.click();
    await expect(clips(page)).toHaveCount(0);
    await page.evaluate(() => Object.assign(window, { __pick: ['picked', 'Voice'] }));
    await openFileMenu(page, 'Load Project Folder');
    await expect(clips(page)).toHaveCount(1);
  };
  await open();
  await expect(clips(page).locator('[data-waveform]')).toBeVisible();

  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const song = await (await root.getDirectoryHandle('picked')).getDirectoryHandle('Voice');
    await song.removeEntry('audio', { recursive: true });
  });
  await open();
  await expect(clips(page)).toContainText('Missing sound: take.wav');
});

test('clips keep playing through a loop', async ({ page }) => {
  await page.addInitScript(() => {
    const starts: Array<{ when: number; duration: number }> = [];
    Object.assign(window, { __starts: starts });
    const original = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when = 0, ...rest: number[]) {
      // 0.5초 이하로 잘라 예약하는 것은 오디오 조각입니다.
      if (this.buffer && this.buffer.duration <= 0.5) starts.push({ when, duration: this.buffer.duration });
      return original.call(this, when, ...rest);
    };
  });
  await emptyProject(page);
  await importFiles(page, wav('loop.wav', 2));
  await expect(clips(page)).toHaveCount(1);
  await page.keyboard.press('l');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const starts = () => page.evaluate(() => (window as unknown as { __starts: Array<{ when: number; duration: number }> }).__starts);
  // 한 마디(2초) 반복을 두 번 넘게 지납니다.
  await expect.poll(async () => (await starts()).reduce((sum, item) => sum + item.duration, 0), { timeout: 30_000 })
    .toBeGreaterThan(5);
  const played = await starts();
  for (let index = 1; index < played.length; index++) {
    expect(Math.abs(played[index].when - played[index - 1].when - played[index - 1].duration)).toBeLessThan(1e-4);
  }
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
});

test('slices of a 44100 Hz file at a 48000 Hz context render like one piece', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async (bytes) => {
    const paths = ['/src/core/audio/audioClipPlayer.ts', '/src/core/audio/soundBlocks.ts', '/src/core/audio/clipRender.ts'];
    const [player, blocks, render] = await Promise.all(paths.map(path => import(/* @vite-ignore */ path)));
    const file = new Blob([new Uint8Array(bytes)]);
    const context = new OfflineAudioContext(1, 48000 * 3, 48000);
    const sounds = blocks.createSoundBlocks(async () => file);
    const clip = {
      id: 'c', trackId: 't', soundId: 's', startTick: 0, offsetSeconds: 0, durationSeconds: 2.5, gain: 1,
      fadeInSeconds: 0, fadeOutSeconds: 0,
    };
    const output = {
      sampleRate: 48000,
      now: () => 0,
      play: (_track: unknown, channels: Float32Array<ArrayBuffer>[], when: number) => {
        const buffer = context.createBuffer(1, channels[0].length, 48000);
        buffer.copyToChannel(channels[0], 0);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.start(when);
        return { release: () => {} };
      },
    };
    const clips = new player.AudioClipPlayer(() => output, sounds);
    const project = { timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 500000 }] }, tracks: [{ id: 't' }], audioClips: [clip] };
    await clips.prime(project, 0);
    // 실제 재생처럼 기준점을 조금 뒤(4800프레임)에 둡니다.
    clips.update({ project, anchor: { timelineTime: 0, audioTime: 0.1 }, loop: null, lookaheadSeconds: 3 });
    for (let i = 0; i < 4; i++) await sounds.settled();
    const rendered = (await context.startRendering()).getChannelData(0);
    const source = new Float32Array((bytes.length - 44) / 2);
    const view = new DataView(new Uint8Array(bytes).buffer);
    for (let i = 0; i < source.length; i++) source[i] = view.getInt16(44 + i * 2, true) / 32768;
    const request = { first: 0, count: 48000 * 2, offsetFrames: 0, sourceRate: 44100, outputRate: 48000 };
    const whole = render.renderSlice([source], 0, request, () => 1)[0];
    let worst = 0;
    for (let i = 0; i < whole.length; i++) worst = Math.max(worst, Math.abs(rendered[4800 + i] - whole[i]));
    return { worst, level: Math.max(...rendered.subarray(27800, 29800)) };
  }, [...wavBytes(44100 * 3, 44100)]);
  expect(result.level).toBeGreaterThan(0.3);
  expect(result.worst).toBeLessThan(1e-6);
});

test('clips go through the track meter and follow mute and solo while playing', async ({ page }) => {
  await emptyProject(page);
  await importFiles(page, wav('take.wav', 30));
  await expect(clips(page)).toHaveCount(1);
  const level = () => page.evaluate(async () => {
    const paths = ['/src/core/audio/PlaybackController.ts', '/src/store/projectState.ts'];
    const [controller, state] = await Promise.all(paths.map(path => import(/* @vite-ignore */ path)));
    const track = state.getProject().tracks[1];
    const value = controller.playbackController.getTrackLevel(track.id);
    // dB 값입니다.
    return value ? Math.max(value.left, value.right) : -1000;
  });
  const header = trackHeader(page, 'take');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(level, { timeout: 15_000 }).toBeGreaterThan(-30);
  await header.getByTitle('Mute', { exact: true }).click();
  await expect.poll(level).toBeLessThan(-60);
  await header.getByTitle('Mute (Manual)').click();
  await expect.poll(level).toBeGreaterThan(-30);
  // 다른 트랙의 솔로는 오디오 트랙도 끕니다.
  await trackHeader(page, 'Track 1').getByTitle('Solo').click();
  await expect.poll(level).toBeLessThan(-60);
  await trackHeader(page, 'Track 1').getByTitle('Solo').click();
  await expect.poll(level).toBeGreaterThan(-30);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(level).toBeLessThan(-60);
});

interface ClipStart { when: number; now: number; context: number }

/** 0.5초씩 잘라 예약하는 오디오 조각과 그 밖의 소리의 시작을 기록합니다. */
const recordStarts = (page: Page) => page.addInitScript(() => {
  const clipStarts: ClipStart[] = [];
  const noteStarts: number[] = [];
  const contexts: BaseAudioContext[] = [];
  Object.assign(window, { __clipStarts: clipStarts, __noteStarts: noteStarts });
  const original = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when = 0, ...rest: number[]) {
    if (!contexts.includes(this.context)) contexts.push(this.context);
    if (this.buffer?.duration === 0.5) {
      clipStarts.push({ when, now: this.context.currentTime, context: contexts.indexOf(this.context) });
    } else if (this.buffer) noteStarts.push(when);
    return original.call(this, when, ...rest);
  };
});
const clipStarts = (page: Page) => page.evaluate(() => (window as unknown as { __clipStarts: ClipStart[] }).__clipStarts);
const play = (page: Page) => page.getByRole('button', { name: 'Play', exact: true }).click();
const pause = (page: Page) => page.getByRole('button', { name: 'Pause', exact: true }).click();
const setBufferSize = (page: Page, size: number) => page.evaluate(async value => {
  const path = '/src/store/actions/settingsActions.ts';
  (await import(/* @vite-ignore */ path)).setAudioBufferSize(value);
}, size);

test('clips start on the same sample as notes at the default buffer size', async ({ page }) => {
  await recordStarts(page);
  await emptyProject(page);
  await importFiles(page, wav('take.wav', 2));
  await expect(clips(page)).toHaveCount(1);
  const bufferSize = await page.evaluate(async () => {
    const paths = ['/src/store/projectState.ts', '/src/domain/projectSettings.ts', '/src/store/midiPartActions.ts'];
    const [state, settings, parts] = await Promise.all(paths.map(path => import(/* @vite-ignore */ path)));
    parts.addMidiPart({
      id: 'note', trackId: state.getProject().tracks[0].id, startTick: 0, durationTicks: 1920,
      notes: [{ note: 60, velocity: 100, startTick: 0, durationTicks: 480 }],
    });
    return settings.readAudioBufferSize(state.getProject());
  });
  expect(bufferSize).toBe(2048);
  await play(page);
  await expect.poll(async () => (await clipStarts(page)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  const notes = await page.evaluate(() => (window as unknown as { __noteStarts: number[] }).__noteStarts);
  const first = (await clipStarts(page))[0].when;
  expect(Math.min(...notes.map(when => Math.abs(when - first)))).toBeLessThan(1 / 40000);
});

test('clips continue after the buffer size changes during playback and while stopped', async ({ page }) => {
  await recordStarts(page);
  await emptyProject(page);
  await importFiles(page, wav('take.wav', 30));
  await expect(clips(page)).toHaveCount(1);
  /** 마지막 재생에서 예약한 조각이 그 컨텍스트의 지금 시각에 맞는지 봅니다. */
  const playsOn = async (context: number) => {
    await expect.poll(async () => (await clipStarts(page)).filter(start => start.context === context).length,
      { timeout: 30_000 }).toBeGreaterThan(3);
    for (const start of (await clipStarts(page)).filter(item => item.context === context)) {
      expect(start.when - start.now).toBeGreaterThan(-0.001);
      expect(start.when - start.now).toBeLessThan(3);
    }
  };
  await play(page);
  await playsOn(0);
  // 재생 중에 바꾼 값은 멈출 때 적용합니다.
  await setBufferSize(page, 256);
  const before = (await clipStarts(page)).length;
  await expect.poll(async () => (await clipStarts(page)).length).toBeGreaterThan(before);
  expect((await clipStarts(page)).every(start => start.context === 0)).toBe(true);
  await pause(page);
  await play(page);
  await playsOn(1);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await setBufferSize(page, 1024);
  await play(page);
  await playsOn(2);
  await pause(page);
});

test('a file imported during playback lands at the playhead', async ({ page }) => {
  await emptyProject(page);
  await importFiles(page, wav('long.wav', 30));
  await expect(clips(page)).toHaveCount(1);
  await play(page);
  const playhead = () => page.evaluate(async () => {
    const path = '/src/utils/playbackTimeStore.ts';
    return (await import(/* @vite-ignore */ path)).getPlaybackTime() as number;
  });
  await expect.poll(playhead, { timeout: 30_000 }).toBeGreaterThan(1.5);
  const chooser = page.waitForEvent('filechooser');
  await fileButton(page).hover();
  const entry = page.getByRole('button', { name: 'Import Audio', exact: true });
  const before = await playhead();
  await entry.click();
  const after = await playhead();
  // 고르는 창에서 시간을 보내도 누른 때의 위치에 놓습니다.
  await page.waitForTimeout(1500);
  await (await chooser).setFiles([wav('now.wav', 1)]);
  await expect(clips(page)).toHaveCount(2);
  const seconds = (await stored(page))[1].startTick / 960;
  expect(seconds).toBeGreaterThan(before - 0.05);
  expect(seconds).toBeLessThan(after + 0.05);
  await pause(page);
});
