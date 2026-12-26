import { expect } from '@playwright/test';
import { importQaProject, test, trackHeader } from './fixtures/sequencer';

test('loads the bundled demo and keeps Record disabled', async ({ page }) => {
  await page.goto('/');
  await expect(trackHeader(page, 'Jace - Glassy Snow')).toBeVisible();
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Recording unavailable' })).toBeDisabled();
});

test('drags a note one snap step and undoes it', async ({ page }) => {
  await importQaProject(page);
  const quantize = page.getByRole('button', { name: 'Quantize', exact: true });
  await expect(quantize).toHaveAttribute('aria-pressed', 'false');
  await quantize.click();
  await expect(quantize).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-part-id="qa-short-1"]').dblclick();
  const notes = page.locator('[data-note-pitch]');
  const middleC = notes.and(page.locator('[data-note-pitch="60"]'));
  const other = notes.and(page.locator('[data-note-pitch="64"]'));
  await expect(notes).toHaveCount(2);
  await expect(middleC).toHaveAttribute('data-note-start', '0');
  await expect(middleC).toHaveAttribute('data-note-duration', '360');
  await middleC.scrollIntoViewIfNeeded();
  const start = await middleC.boundingBox();
  const nextBeat = await other.boundingBox();
  expect(start).not.toBeNull();
  expect(nextBeat).not.toBeNull();
  if (!start || !nextBeat) throw new Error('Expected visible QA notes');
  const x = start.x + start.width / 2;
  const y = start.y + start.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + nextBeat.x - start.x, y, { steps: 8 });
  await page.mouse.up();
  await expect(middleC).toHaveAttribute('data-note-start', '480');
  await expect(middleC).toHaveAttribute('data-note-duration', '360');
  await expect(notes).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(middleC).toHaveAttribute('data-note-start', '0');
  await expect(middleC).toHaveAttribute('data-note-duration', '360');
  await expect(other).toHaveAttribute('data-note-start', '480');
  await expect(notes).toHaveCount(2);
});

test('keeps manual mute independent of automatic solo gates', async ({ page }) => {
  await importQaProject(page);
  const showMixer = page.getByTitle('Show Mixer', { exact: true });
  if (await showMixer.isVisible()) await showMixer.click();
  const channels = page.locator('[data-mixer-channel]');
  const piano = channels.filter({ has: page.getByText('QA Piano', { exact: true }) });
  const longPart = channels.filter({ has: page.getByText('QA Long Part', { exact: true }) });
  const mutePiano = piano.locator('button[title^="Mute"]');
  const muteLongPart = longPart.locator('button[title^="Mute"]');
  const soloLongPart = longPart.getByTitle('Solo', { exact: true });
  const soloPiano = piano.getByTitle('Solo', { exact: true });

  await mutePiano.click();
  await expect(mutePiano).toHaveAttribute('aria-pressed', 'true');
  await expect(mutePiano).toHaveAttribute('title', 'Mute (Manual)');
  await soloLongPart.click();
  await expect(soloLongPart).toHaveAttribute('aria-pressed', 'true');
  await expect(mutePiano).toHaveAttribute('title', 'Mute (Manual)');
  await soloLongPart.click();
  await expect(soloLongPart).toHaveAttribute('aria-pressed', 'false');
  await expect(mutePiano).toHaveAttribute('title', 'Mute (Manual)');
  await mutePiano.click();
  await soloPiano.click();
  await expect(soloPiano).toHaveAttribute('aria-pressed', 'true');
  await expect(muteLongPart).toHaveAttribute('title', 'Mute (Auto)');
  await expect(muteLongPart).toHaveAttribute('aria-pressed', 'true');
  await soloPiano.click();
  await expect(soloPiano).toHaveAttribute('aria-pressed', 'false');
  await expect(muteLongPart).toHaveAttribute('title', 'Mute');
  await expect(muteLongPart).toHaveAttribute('aria-pressed', 'false');
});

test('releases the original piano preview on key, outside, blur and editor close', async ({ page }) => {
  const audioEvents: Array<{ kind: string; id: number; delay?: number }> = [];
  await page.exposeBinding('observePreviewAudio', (_source, event: typeof audioEvents[number]) => {
    audioEvents.push(event);
  });
  await page.addInitScript(() => {
    const observe = (event: { kind: string; id: number; delay?: number }) => {
      void (window as unknown as {
        observePreviewAudio: (payload: typeof event) => Promise<void>;
      }).observePreviewAudio(event);
    };
    const ids = new WeakMap<AudioBufferSourceNode, number>();
    let nextId = 0;
    const originalStart = AudioBufferSourceNode.prototype.start;
    const originalStop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const id = ++nextId;
      ids.set(this, id);
      originalStart.apply(this, args);
      observe({ kind: 'start', id });
    };
    AudioBufferSourceNode.prototype.stop = function (when = 0) {
      originalStop.call(this, when);
      observe({ kind: 'stop', id: ids.get(this) ?? -1, delay: when - this.context.currentTime });
    };
  });
  await importQaProject(page);
  for (const pitch of [60, 61]) {
    await page.locator('[data-part-id="qa-short-1"]').dblclick();
    const key = page.locator(`[data-piano-key="${pitch}"]`);
    for (const release of ['same key', 'different key', 'outside', 'blur', 'unmount']) {
      const before = audioEvents.length;
      const position = await key.evaluate(element => ({
        x: element.clientWidth - 4,
        y: element.clientHeight / 2,
      }));
      await key.hover({ position });
      await page.mouse.down();
      await expect.poll(() => audioEvents.slice(before).filter(event => event.kind === 'start').length).toBe(1);
      const voice = audioEvents.slice(before).find(event => event.kind === 'start')!;
      if (release === 'different key') {
        const other = await page.locator('[data-piano-key="62"]').boundingBox();
        if (!other) throw new Error('Expected visible destination key');
        await page.mouse.move(other.x + other.width - 4, other.y + other.height / 2);
      } else if (release === 'outside') {
        // A target that stops propagation must still reach the window capture listener.
        const target = await page.getByRole('heading', { name: 'MIDI Editor', exact: true }).boundingBox();
        if (!target) throw new Error('Expected visible off-key target');
        const point = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
        await page.mouse.move(point.x, point.y);
        await page.evaluate(({ x, y }) => {
          const element = document.elementFromPoint(x, y);
          if (!element || element.closest('[data-piano-key]')) throw new Error('Expected an off-key target');
          element.addEventListener('mouseup', event => event.stopPropagation(), { once: true });
        }, point);
      } else if (release === 'blur') {
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      } else if (release === 'unmount') {
        await page.keyboard.press('Escape');
        await expect(key).toHaveCount(0);
      }
      await page.mouse.up();
      await expect.poll(() => audioEvents.filter(event =>
        event.kind === 'stop' && event.id === voice.id && (event.delay ?? 1) < 0.05,
      ).length, { message: `${pitch}: release on ${release} stops the original audio source once` }).toBe(1);
    }
  }
});

test('applies an inspector action to the track clicked just before it', async ({ page }) => {
  await importQaProject(page);
  const showInspector = page.getByTitle('Show Inspector', { exact: true });
  if (await showInspector.isVisible()) await showInspector.click();
  await trackHeader(page, 'QA Piano').getByText('QA Piano', { exact: true }).click();
  await page.getByTitle('Add Effect', { exact: true }).click();
  // The selection must already point at the clicked track, not at the previously selected master channel.
  await expect(page.getByRole('button', { name: 'Move eq effect 1' })).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.getByRole('button', { name: 'Move eq effect 1' })).toBeVisible();
});

test('keeps the track name editor open while an IME composition is confirmed', async ({ page }) => {
  await importQaProject(page);
  await trackHeader(page, 'QA Piano').getByText('QA Piano', { exact: true }).dblclick();
  const input = page.getByRole('textbox', { name: 'Track name' });
  await input.fill('한글');
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(input).toBeVisible();
  await input.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(input).toHaveValue('한글');
  await input.press('Enter');
  await expect(input).toBeHidden();
  await expect(trackHeader(page, '한글')).toBeVisible();
});

test('keeps the ruler and the grid aligned with clips across tempo changes and long songs', async ({ page }) => {
  await importQaProject(page);
  const part = (id: string, startTick: number) => ({ id, trackId: 't', startTick, durationTicks: 1920, notes: [] });
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({
    name: 'tempo.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      version: 2,
      timing: {
        ppqn: 480,
        tempoMap: [{ tick: 0, mpqn: 500000 }, { tick: 3840, mpqn: 1000000 }],
        timeSigMap: [{ tick: 0, num: 4, den: 4 }],
      },
      tracks: [{ id: 't', name: 'Tempo', instrument: 'piano', volume: 0.8, pan: 0, effects: [], solo: false, mute: false, mutedBySolo: false }],
      midiParts: [part('slow', 7680), part('far', 1920 * 400)],
    })),
  });
  const left = (selector: string) => page.locator(selector).first().evaluate((node) => parseFloat((node as HTMLElement).style.left));
  await expect(page.locator('[data-part-id="slow"]')).toBeVisible();
  // Bar 5 starts after two bars at 120 BPM and two bars at 60 BPM: 12 seconds at 50 px/s.
  expect(await left('[data-part-id="slow"]')).toBe(600);
  expect(await left('[data-measure="5"]')).toBe(600);
  // The clip at bar 401 lies far past the default 150 bars and must still be reachable by scrolling.
  await page.locator('#timeline-scrollbar').evaluate((node) => { node.scrollLeft = 79_700; });
  const far = page.locator('[data-part-id="far"]');
  await expect(far).toBeInViewport();
  // Only the bars around the viewport are drawn, and they follow the scroll position.
  await expect(page.locator('[data-measure="401"]').first()).toBeInViewport();
  await expect(page.locator('[data-measure="5"]')).toHaveCount(0);
});

test('finishes a note drag when the pointer is released outside the piano roll', async ({ page }) => {
  await importQaProject(page);
  await page.getByRole('button', { name: 'Quantize', exact: true }).click();
  await page.locator('[data-part-id="qa-short-1"]').dblclick();
  const middleC = page.locator('[data-note-pitch="60"]');
  const other = page.locator('[data-note-pitch="64"]');
  await middleC.scrollIntoViewIfNeeded();
  const start = await middleC.boundingBox();
  const nextBeat = await other.boundingBox();
  if (!start || !nextBeat) throw new Error('Expected visible QA notes');
  const x = start.x + start.width / 2;
  const y = start.y + start.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + nextBeat.x - start.x, y, { steps: 8 });
  await page.mouse.move(x + nextBeat.x - start.x, 2);
  await page.mouse.up();
  await expect(middleC).toHaveAttribute('data-note-start', '480');
  // The released note must no longer follow the pointer.
  await page.mouse.move(x, y, { steps: 4 });
  await expect(middleC).toHaveAttribute('data-note-start', '480');
  await expect(page.locator('[data-note-pitch]')).toHaveCount(2);

  // Losing window focus also finishes the drag.
  const moved = await middleC.boundingBox();
  if (!moved) throw new Error('Expected the moved note');
  await page.mouse.move(moved.x + moved.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 8 });
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(middleC).toHaveAttribute('data-note-start', '0');
  await page.mouse.up();
});

test('finishes a clip drag when the window loses focus', async ({ page }) => {
  await importQaProject(page);
  const clip = page.locator('[data-part-id="qa-short-1"]');
  const left = () => clip.evaluate((node) => parseFloat((node as HTMLElement).style.left));
  const before = await left();
  const box = await clip.boundingBox();
  if (!box) throw new Error('Expected the QA clip');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 200, y, { steps: 8 });
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const dropped = await left();
  expect(dropped).toBeGreaterThan(before);
  // The clip must stay where it was when focus was lost.
  await page.mouse.move(x + 400, y, { steps: 8 });
  await page.mouse.up();
  expect(await left()).toBe(dropped);
});

test('drops the selection of a track and clip that were removed elsewhere', async ({ page }) => {
  await importQaProject(page);
  await page.locator('[data-part-id="qa-short-1"]').click();
  const duplicate = page.getByText('Duplicate', { exact: true }).locator('..');
  await expect(duplicate).not.toHaveClass(/disabled/);
  // Removal without any UI action stands in for a collaborator or an undo.
  await page.evaluate(async () => {
    const store = await import('/src/store/projectStore.ts' as string);
    const trackId = store.getProject().midiParts.find((part: { id: string }) => part.id === 'qa-short-1').trackId;
    store.removeTrack(trackId);
  });
  await expect(duplicate).toHaveClass(/disabled/);
  await expect(page.getByText('No track selected')).toBeVisible();
});

test('keeps the track list aligned with the vertically scrolled arrangement', async ({ page }) => {
  await importQaProject(page);
  const hideMixer = page.getByTitle('Hide Mixer', { exact: true });
  if (await hideMixer.isVisible()) await hideMixer.click();
  await page.setViewportSize({ width: 1280, height: 260 });
  const header = trackHeader(page, 'QA Piano');
  const clip = page.locator('[data-part-id="qa-short-1"]');
  const top = async () => [(await header.boundingBox())?.y ?? 0, (await clip.boundingBox())?.y ?? 0];
  const before = await top();
  await clip.hover();
  await page.mouse.wheel(0, 60);
  await expect.poll(async () => (await top())[1]).toBeLessThan(before[1]);
  await expect.poll(async () => {
    const after = await top();
    return Math.round((after[0] - before[0]) - (after[1] - before[1]));
  }).toBe(0);
});

test('loads the developer panel on demand in development mode', async ({ page }) => {
  await importQaProject(page);
  const panel = page.getByText('LATENCY HINT', { exact: true });
  await expect(panel).toHaveCount(0);
  for (let i = 0; i < 10; i++) await page.getByTitle(/^Switch to (light|dark) mode$/).click();
  await expect(panel).toBeVisible();
});

test('keeps the audio engine through a cancelled unload and a back/forward cache visit', async ({ page }) => {
  await importQaProject(page);
  const audioTime = () => page.evaluate(async () => {
    const audio = await import('/src/core/audio/PlaybackController.ts' as string);
    return audio.playbackController.getEngine().getCurrentTime() as number;
  });
  await page.keyboard.press('Space');
  await expect.poll(audioTime).toBeGreaterThan(0.3);
  const before = await audioTime();
  await page.evaluate(() => {
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  });
  await expect.poll(audioTime).toBeGreaterThan(before + 0.3);
});
