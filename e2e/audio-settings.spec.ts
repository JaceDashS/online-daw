import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { importQaProject, test } from './fixtures/sequencer';
import { pauseButton, playButton } from './fixtures/clock';

test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

type AudioWindow = Window & {
  latencyHints: unknown[];
  micTracks: MediaStreamTrack[];
  fakeNoteOn: () => void;
};

/** 만든 컨텍스트의 latencyHint, 연 마이크 트랙을 기록하고 가짜 MIDI 건반을 둔다. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const win = window as unknown as AudioWindow;
    win.latencyHints = [];
    win.micTracks = [];
    window.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super(options);
        if (options?.latencyHint !== undefined) win.latencyHints.push(options.latencyHint);
      }
    };
    const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await getUserMedia(constraints);
      win.micTracks.push(...stream.getTracks());
      return stream;
    };
    const port = { id: 'kb', name: 'Fake Keys', state: 'connected', onmidimessage: null as ((event: unknown) => void) | null };
    const access = { inputs: new Map([['kb', port]]), onstatechange: null };
    Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: () => Promise.resolve(access) });
    win.fakeNoteOn = () => {
      port.onmidimessage?.({ data: new Uint8Array([0x90, 60, 100]), timeStamp: performance.now() });
      port.onmidimessage?.({ data: new Uint8Array([0x80, 60, 0]), timeStamp: performance.now() });
    };
  });
});

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Audio settings' });
const bufferSelect = (page: Page) => dialog(page).getByLabel('Buffer size');
const lastHint = (page: Page) => page.evaluate(() => (window as unknown as AudioWindow).latencyHints.at(-1));
const micStates = (page: Page) => page.evaluate(() => (window as unknown as AudioWindow).micTracks.map(track => track.readyState));

async function openFromFileMenu(page: Page): Promise<void> {
  await page.getByTitle('File operations').click();
  await page.getByRole('button', { name: 'Audio settings' }).click();
  await expect(dialog(page)).toBeVisible();
}

async function saveProject(page: Page): Promise<string> {
  await page.getByTitle('File operations').click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Project Name:' });
  await name.fill('settings');
  const download = page.waitForEvent('download', item => item.suggestedFilename().endsWith('.json'));
  await name.press('Enter');
  return readFile((await (await download).path())!, 'utf8');
}

test('uses 2048 by default and keeps a new size in the saved project', async ({ page }) => {
  await importQaProject(page);
  await openFromFileMenu(page);
  await expect(bufferSelect(page)).toHaveValue('2048');
  await expect.poll(() => lastHint(page)).toBeCloseTo(2048 / 48000 * 2, 6);
  await expect(dialog(page).getByTestId('reported-latency')).toContainText(/output [\d.]+ ms, processing [\d.]+ ms/);
  await expect(dialog(page).getByTestId('recording-offset')).toContainText(/Automatic \d+ ms, total \d+ ms/);

  await bufferSelect(page).selectOption('512');
  await expect.poll(() => lastHint(page)).toBeCloseTo(512 / 48000 * 2, 6);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);

  const saved = await saveProject(page);
  expect(JSON.parse(saved).settings).toEqual({ audioBufferSize: 512 });

  // 다른 곡을 열면 기본값으로, 저장한 곡을 다시 열면 그 값으로 돌아온다.
  const open = (content: string) => page.locator('input[type=file][accept=".json,.zip"]')
    .setInputFiles({ name: 'song.json', mimeType: 'application/json', buffer: Buffer.from(content) });
  const { settings, ...old } = JSON.parse(saved);
  expect(settings).toBeDefined();
  await open(JSON.stringify(old));
  await openFromFileMenu(page);
  await expect(bufferSelect(page)).toHaveValue('2048');
  await page.keyboard.press('Escape');
  await open(saved);
  await openFromFileMenu(page);
  await expect(bufferSelect(page)).toHaveValue('512');
});

test('works with the keyboard and is reachable from the MIDI menu', async ({ page }) => {
  await importQaProject(page);
  const file = page.getByTitle('File operations');
  await file.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Audio settings' }).press('Enter');
  await expect(dialog(page)).toBeVisible();
  // 포커스는 창 안을 돌고, 뒤의 단축키는 듣지 않는다.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.closest('[role=dialog]') !== null)).toBe(true);
  }
  await dialog(page).getByRole('button', { name: 'Close audio settings' }).focus();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(file).toBeFocused();

  const midi = page.locator('[data-midi-status]');
  await midi.click();
  await page.getByRole('dialog', { name: 'MIDI input' }).getByRole('button', { name: 'Audio settings' }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByTestId('midi-input-status')).toHaveText('MIDI connected: Fake Keys');
  await dialog(page).getByRole('button', { name: 'Open MIDI input' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'MIDI input' }).getByRole('combobox')).toBeVisible();
  await expect(midi).toBeFocused();
});

test('says that a size chosen while playing applies when playback stops', async ({ page }) => {
  await importQaProject(page);
  await playButton(page).click();
  await openFromFileMenu(page);
  await expect.poll(() => lastHint(page)).toBeCloseTo(2048 / 48000 * 2, 6);
  await bufferSelect(page).selectOption('1024');
  await expect(dialog(page).getByText('The new size applies when playback stops.')).toBeVisible();
  expect(await lastHint(page)).toBeCloseTo(2048 / 48000 * 2, 6);
  await page.keyboard.press('Escape');
  await pauseButton(page).click();
  await expect.poll(() => lastHint(page)).toBeCloseTo(1024 / 48000 * 2, 6);
});

test('asks for the microphone only on the button, shows the level and releases it', async ({ page }) => {
  await importQaProject(page);
  await openFromFileMenu(page);
  await expect(dialog(page).getByLabel('Output device')).toBeVisible();
  expect(await micStates(page)).toEqual([]);

  await dialog(page).getByRole('button', { name: 'Use microphone' }).click();
  const meter = dialog(page).getByRole('meter', { name: 'Input level' });
  await expect.poll(async () => Number(await meter.getAttribute('aria-valuenow'))).toBeGreaterThan(0);
  expect(await micStates(page)).toEqual(['live']);

  await dialog(page).getByRole('button', { name: 'Stop microphone' }).click();
  await expect.poll(() => micStates(page)).toEqual(['ended']);

  await dialog(page).getByRole('button', { name: 'Use microphone' }).click();
  await expect(meter).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => micStates(page)).toEqual(['ended', 'ended']);
});

test('restores the local values and falls back when a saved device is gone', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('online-sequencer:audio-devices',
    JSON.stringify({ inputDeviceId: 'gone', outputDeviceId: 'gone', recordingOffsetMs: 25 })));
  await importQaProject(page);
  await openFromFileMenu(page);
  await expect(dialog(page).getByLabel('Recording offset correction (ms)')).toHaveValue('25');
  await dialog(page).getByRole('button', { name: 'Use microphone' }).click();
  await expect(dialog(page).getByText('The saved input device is not available. The system microphone is used.')).toBeVisible();
  await expect(dialog(page).getByLabel('Output device')).toHaveValue('');
  await dialog(page).getByLabel('Recording offset correction (ms)').fill('-9999');
  await dialog(page).getByLabel('Recording offset correction (ms)').press('Enter');
  await expect(dialog(page).getByLabel('Recording offset correction (ms)')).toHaveValue('-500');
});

for (const action of ['a MIDI note', 'arming the recording'] as const) {
  test(`shows the buffer hint once on ${action}`, async ({ page }) => {
    await importQaProject(page);
    const midi = page.locator('[data-midi-status]');
    await midi.click();
    await expect(midi).toHaveAttribute('data-midi-status', 'connected');
    await page.keyboard.press('Escape');
    const hint = page.getByText('A smaller buffer size reduces the delay when you play or record live.');
    await expect(hint).toHaveCount(0);

    const act = () => action === 'a MIDI note'
      ? page.evaluate(() => (window as unknown as AudioWindow).fakeNoteOn())
      : page.locator('[data-recording-state]').click();
    await act();
    await expect(hint).toHaveCount(1);
    await act();
    await expect(hint).toHaveCount(1);
    await page.getByRole('button', { name: 'Open settings' }).click();
    await expect(dialog(page)).toBeVisible();
  });
}
