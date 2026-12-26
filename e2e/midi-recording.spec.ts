import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { importQaProject, qaProject, test, trackHeader } from './fixtures/sequencer';
import { playButton } from './fixtures/clock';
import { wavBytes } from '../scripts/unit-tests/song-wav';

/** 가짜 MIDI 장치. 실제 건반이 아니라 `requestMIDIAccess`를 바꿔 메시지를 넣습니다. */
interface FakeMidi {
  requests: number;
  plug(id: string, name: string): void;
  unplug(id: string): void;
  send(id: string, data: number[]): number;
}
interface Start { at: number; when: number; now: number; seconds: number }
type FakeWindow = Window & { fakeMidi: FakeMidi; starts: Start[] };

async function installFakeMidi(page: Page, { refuse = false, devices = [['kb', 'Fake Keys']] } = {}): Promise<void> {
  await page.addInitScript(({ refuse, devices }) => {
    type Port = { id: string; name: string; state: string; onmidimessage: ((event: unknown) => void) | null };
    const ports = new Map<string, Port>();
    const access = { inputs: ports, onstatechange: null as ((event: unknown) => void) | null };
    const make = (id: string, name: string) => ports.set(id, { id, name, state: 'connected', onmidimessage: null });
    devices.forEach(([id, name]) => make(id, name));
    const win = window as unknown as FakeWindow;
    win.fakeMidi = {
      requests: 0,
      plug(id, name) { make(id, name); access.onstatechange?.({}); },
      unplug(id) { ports.delete(id); access.onstatechange?.({}); },
      send(id, data) {
        const at = performance.now();
        ports.get(id)!.onmidimessage?.({ data: new Uint8Array(data), timeStamp: at });
        return at;
      },
    };
    Object.defineProperty(navigator, 'requestMIDIAccess', {
      configurable: true,
      value: () => {
        win.fakeMidi.requests++;
        return refuse ? Promise.reject(new DOMException('refused', 'NotAllowedError')) : Promise.resolve(access);
      },
    });
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = descriptor => (descriptor.name as string) === 'midi'
      ? Promise.resolve({ state: 'prompt' } as PermissionStatus)
      : query(descriptor);
    // 소리가 실제로 시작을 예약한 순간을 기록해 지연을 잰다.
    win.starts = [];
    for (const type of [AudioScheduledSourceNode, AudioBufferSourceNode]) {
      const start = type.prototype.start;
      if (!Object.prototype.hasOwnProperty.call(type.prototype, 'start')) continue;
      type.prototype.start = function (this: AudioScheduledSourceNode, when = 0, ...rest: number[]) {
        win.starts.push({
          at: performance.now(), when, now: this.context.currentTime,
          seconds: (this as AudioBufferSourceNode).buffer?.duration ?? 0,
        });
        return (start as (...args: number[]) => void).call(this, when, ...rest);
      };
    }
  }, { refuse, devices });
}

const midiButton = (page: Page) => page.locator('[data-midi-status]');
const recordButton = (page: Page) => page.locator('[data-recording-state]');
const parts = (page: Page) => page.locator('[data-part-id]');

const send = (page: Page, data: number[]) =>
  page.evaluate(bytes => (window as unknown as FakeWindow).fakeMidi.send('kb', bytes), data);

async function tap(page: Page, note: number, holdMs = 200): Promise<void> {
  await send(page, [0x90, note, 100]);
  await page.waitForTimeout(holdMs);
  await send(page, [0x80, note, 0]);
}

async function connect(page: Page): Promise<void> {
  await midiButton(page).click();
  await expect(midiButton(page)).toHaveAttribute('data-midi-status', 'connected');
  await page.keyboard.press('Escape');
}

interface SavedPart {
  trackId: string; startTick: number; durationTicks: number;
  notes: Array<{ note: number; startTick: number; durationTicks: number }>;
}

async function save(page: Page): Promise<{ text: string; midiParts: SavedPart[] }> {
  await page.getByTitle('File operations').hover();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Project Name:' });
  await name.fill('take');
  const download = page.waitForEvent('download', item => item.suggestedFilename().endsWith('.json'));
  await name.press('Enter');
  const text = await readFile((await (await download).path())!, 'utf8');
  return { text, midiParts: JSON.parse(text).midiParts };
}

/** 곡은 첫 재생에 샘플을 읽은 뒤에 시작하므로, 녹음이 시작되기를 넉넉히 기다린다. */
const expectRecording = (page: Page) =>
  expect(recordButton(page)).toHaveAttribute('data-recording-state', 'recording', { timeout: 20_000 });

const takeOf = async (page: Page) => (await save(page)).midiParts.filter(part => part.trackId === 'qa-track-3');

test('a refused permission is asked only from the menu and says what to do', async ({ page }) => {
  await installFakeMidi(page, { refuse: true });
  await importQaProject(page);
  await expect(midiButton(page)).toHaveAttribute('data-midi-status', 'idle');
  expect(await page.evaluate(() => (window as unknown as FakeWindow).fakeMidi.requests)).toBe(0);
  await midiButton(page).click();
  await expect(midiButton(page)).toHaveAttribute('data-midi-status', 'denied');
  await expect(page.getByRole('dialog', { name: 'MIDI input' })).toContainText('site settings');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('a device can be plugged in and unplugged while the app is open', async ({ page }) => {
  await installFakeMidi(page, { devices: [] });
  await importQaProject(page);
  await midiButton(page).click();
  await expect(midiButton(page)).toHaveAttribute('data-midi-status', 'no-device');
  await recordButton(page).click();
  await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'idle');
  await page.evaluate(() => (window as unknown as FakeWindow).fakeMidi.plug('kb', 'Fake Keys'));
  await expect(midiButton(page)).toHaveAttribute('data-midi-status', 'connected');
  await expect(midiButton(page)).toHaveAttribute('aria-label', 'MIDI connected: Fake Keys');
  await page.evaluate(() => (window as unknown as FakeWindow).fakeMidi.unplug('kb'));
  await expect(midiButton(page)).toHaveAttribute('data-midi-status', 'no-device');
});

test('keys sound at once through the selected track', async ({ page }) => {
  await installFakeMidi(page);
  await importQaProject(page);
  await connect(page);
  const startCount = () => page.evaluate(() => (window as unknown as FakeWindow).starts.length);
  // 샘플을 읽기 전의 누름은 소리가 없으므로, 소리가 날 때까지 기다린다.
  await expect.poll(async () => {
    const before = await startCount();
    await tap(page, 60, 30);
    return (await startCount()) - before;
  }, { timeout: 20_000 }).toBeGreaterThan(0);

  const latencies: number[] = [];
  for (let index = 0; index < 20; index++) {
    const measured = await page.evaluate(() => {
      const win = window as unknown as FakeWindow;
      const before = win.starts.length;
      const sent = win.fakeMidi.send('kb', [0x90, 60, 100]);
      const start = win.starts[before];
      win.fakeMidi.send('kb', [0x80, 60, 0]);
      return start ? { latency: start.at - sent, ahead: start.when - start.now } : null;
    });
    // 메시지 처리 안에서 바로 시작하고, 미래로 미루지 않는다.
    expect(measured).not.toBeNull();
    expect(measured!.ahead).toBeLessThanOrEqual(0.001);
    latencies.push(measured!.latency);
    await page.waitForTimeout(30);
  }
  latencies.sort((a, b) => a - b);
  console.log(`MIDI message to start(): median ${latencies[10].toFixed(2)} ms, max ${latencies[19].toFixed(2)} ms`);
  expect(latencies[10]).toBeLessThan(10);
});

test('records on the selected track, undoes in one step and survives save and open', async ({ page }) => {
  await installFakeMidi(page);
  await importQaProject(page);
  await connect(page);
  await trackHeader(page, 'QA Empty Track').click();
  const before = await parts(page).count();

  await page.keyboard.press('r');
  await expectRecording(page);
  await page.waitForTimeout(600);
  await tap(page, 38);
  await page.waitForTimeout(300);
  await tap(page, 42);
  await expect(page.locator('[data-recording-clip]')).toBeVisible();
  await page.keyboard.press('r');
  await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'idle');
  await expect(page.locator('[data-recording-clip]')).toHaveCount(0);
  await expect(parts(page)).toHaveCount(before + 1);

  const saved = await save(page);
  const [take] = saved.midiParts.filter(part => part.trackId === 'qa-track-3');
  expect(take.notes.map(note => note.note)).toEqual([38, 42]);
  // 0.6초 뒤에 친 음. 120 BPM에서 1초는 960 tick이다.
  expect(take.startTick + take.notes[0].startTick).toBeGreaterThan(300);
  expect(take.startTick + take.notes[0].startTick).toBeLessThan(1400);
  expect(take.notes[0].durationTicks).toBeGreaterThan(100);

  await page.keyboard.press('Control+z');
  await expect(parts(page)).toHaveCount(before);
  await page.keyboard.press('Control+y');
  await expect(parts(page)).toHaveCount(before + 1);

  // 다른 파일을 연 뒤에 저장한 파일을 다시 연다.
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles(qaProject);
  await expect(parts(page)).toHaveCount(before);
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({
    name: 'take.json', mimeType: 'application/json', buffer: Buffer.from(saved.text),
  });
  await expect(parts(page)).toHaveCount(before + 1);
  expect((await takeOf(page))[0].notes).toEqual(take.notes);
});

test('counts in with the metronome on', async ({ page }) => {
  await installFakeMidi(page);
  await importQaProject(page);
  await connect(page);
  await trackHeader(page, 'QA Empty Track').click();
  await page.getByTitle('Metronome').click();
  await recordButton(page).click();
  // 예비 박도 샘플을 모두 읽은 뒤에 시작한다.
  await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'countIn', { timeout: 20_000 });
  await expectRecording(page);
  await tap(page, 38);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'idle');
  const [take] = await takeOf(page);
  expect(take.startTick).toBe(0);
  expect(take.notes).toHaveLength(1);
});

test('every loop pass adds to the same part', async ({ page }) => {
  await installFakeMidi(page);
  await importQaProject(page);
  await connect(page);
  // 첫 마디(2초)를 반복 구간으로 만든다.
  await page.getByRole('button', { name: 'Quantize', exact: true }).click();
  await page.keyboard.press('l');
  const handle = (await page.locator('[data-range-handle="end"]').first().boundingBox())!;
  const bar = (await page.locator('[data-measure="2"]').first().boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + 1, bar.y + bar.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('[data-song-range]').first()).toHaveAttribute('data-song-range', '0-1920');
  await trackHeader(page, 'QA Empty Track').click();
  const before = await parts(page).count();

  await recordButton(page).click();
  await expectRecording(page);
  await page.waitForTimeout(500);
  await tap(page, 36);
  await page.waitForTimeout(1800);
  await tap(page, 38);
  await recordButton(page).click();
  await expect(parts(page)).toHaveCount(before + 1);
  await expect(playButton(page)).toHaveCount(0);

  const takes = await takeOf(page);
  expect(takes).toHaveLength(1);
  expect([takes[0].startTick, takes[0].durationTicks]).toEqual([0, 1920]);
  expect(takes[0].notes.map(note => note.note).sort()).toEqual([36, 38]);
});

/** 곡에 처음부터 4초짜리 오디오 조각을 가진 트랙을 더합니다. */
const addAudioTrack = (page: Page) => page.evaluate(async (bytes) => {
  const paths = ['/src/core/sounds/placeSounds.ts'];
  const [place] = await Promise.all(paths.map(path => import(/* @vite-ignore */ path)));
  await place.placeRecording({ wav: new Blob([new Uint8Array(bytes)]), startTick: 0, name: 'Voice.wav' });
}, [...wavBytes(32000)]);

/** 0.5초씩 잘라 예약하는 것은 오디오 조각입니다. */
const clipStarts = (page: Page) => page.evaluate(() =>
  (window as unknown as FakeWindow).starts.filter(start => start.seconds === 0.5));

test('an audio track can neither be recorded on nor played', async ({ page }) => {
  await installFakeMidi(page);
  await importQaProject(page);
  await connect(page);
  const startCount = () => page.evaluate(() => (window as unknown as FakeWindow).starts.length);
  await expect.poll(async () => {
    const before = await startCount();
    await tap(page, 60, 30);
    return (await startCount()) - before;
  }, { timeout: 20_000 }).toBeGreaterThan(0);

  await page.getByTitle('Add Track').click();
  await page.getByRole('button', { name: 'Audio', exact: true }).click();
  await trackHeader(page, 'Audio 1').click();
  const before = await startCount();
  await tap(page, 60, 50);
  expect(await startCount()).toBe(before);
  await recordButton(page).click();
  await expect(page.getByText('MIDI cannot be recorded on an audio track.', { exact: false })).toBeVisible();
  await expect(recordButton(page)).toHaveAttribute('data-recording-state', 'idle');
});

test('the count-in plays no audio clip', async ({ page }) => {
  await installFakeMidi(page);
  await importQaProject(page);
  await addAudioTrack(page);
  await connect(page);
  await trackHeader(page, 'QA Empty Track').click();
  await page.getByTitle('Metronome').click();
  const clicked = await page.evaluate(() => (window as unknown as FakeWindow).starts.length);
  await recordButton(page).click();
  await expectRecording(page);
  await expect.poll(async () => (await clipStarts(page)).length).toBeGreaterThan(0);
  // 첫 예비 박은 곡의 시작보다 한 마디(2초) 앞입니다.
  const firstClick = await page.evaluate(index => (window as unknown as FakeWindow).starts[index].when, clicked);
  const firstClip = Math.min(...(await clipStarts(page)).map(start => start.when));
  expect(firstClip - firstClick).toBeGreaterThan(1.99);
  expect(firstClip - firstClick).toBeLessThan(2.01);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
});
