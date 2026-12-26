import { readFile } from 'node:fs/promises';
import { expect, type Download, type Page } from '@playwright/test';
import { pauseButton, playButton, seconds } from './fixtures/clock';
import { qaProject, test } from './fixtures/sequencer';

async function noteOns(source: Download | Buffer): Promise<number> {
  const bytes = Buffer.isBuffer(source) ? source : await readFile((await source.path())!);
  let at = 14;
  let count = 0;
  // 이 앱이 쓰는 SMF는 running status가 없으므로 상태 바이트만 따라가며 센다.
  while (at < bytes.length) {
    const end = at + 8 + bytes.readUInt32BE(at + 4);
    at += 8;
    const varLength = () => {
      let value = 0;
      let byte: number;
      do { byte = bytes[at++]; value = value * 128 + (byte & 0x7f); } while (byte & 0x80);
      return value;
    };
    while (at < end) {
      varLength();
      const status = bytes[at++];
      if (status === 0xff) { at++; const length = varLength(); at += length; }
      else {
        if ((status & 0xf0) === 0x90 && bytes[at + 1] > 0) count++;
        at += (status & 0xf0) === 0xc0 ? 1 : 2;
      }
    }
  }
  return count;
}

async function openDemo(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
}

const midiDownload = (page: Page) => page.waitForEvent('download', d => d.suggestedFilename().endsWith('.mid'));

test('Ctrl+S writes every note of the demo song to the MIDI file', async ({ page }) => {
  // 데모는 새 곡이므로 폴더에 저장합니다. 폴더 선택창 대신 OPFS를 씁니다.
  await page.addInitScript(() => Object.assign(window, {
    showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle('picked', { create: true }),
  }));
  await openDemo(page);
  await page.keyboard.press('Control+s');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved to folder “project”.')).toBeVisible();
  const midi = await page.evaluate(async () => {
    const picked = await (await navigator.storage.getDirectory()).getDirectoryHandle('picked');
    const file = await (await picked.getDirectoryHandle('project')).getFileHandle('song.mid');
    return [...new Uint8Array(await (await file.getFile()).arrayBuffer())];
  });
  expect(await noteOns(Buffer.from(midi))).toBe(398);
});

test('Save as MIDI writes the whole demo song by default', async ({ page }) => {
  await openDemo(page);
  await page.getByTitle('File operations').hover();
  await page.getByRole('button', { name: 'Save as MIDI' }).click();
  const download = midiDownload(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await noteOns(await download)).toBe(398);
});

/** QA 프로젝트(120 BPM, 4/4, 음표 10개)를 주어진 범위로 엽니다. */
async function openQa(page: Page, range: [number, number] | null): Promise<void> {
  const project = JSON.parse(await readFile(qaProject, 'utf8'));
  project.exportRangeMeasureStart = range?.[0] ?? null;
  project.exportRangeMeasureEnd = range?.[1] ?? null;
  await openDemo(page);
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({
    name: 'range.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.locator('[data-part-id="qa-short-1"]')).toBeVisible();
}

const rangeMark = (page: Page) => page.locator('[data-song-range]');
const loopButton = (page: Page) => page.getByRole('button', { name: 'Loop', exact: true });
const expectRange = (page: Page, value: string) => expect(rangeMark(page).first()).toHaveAttribute('data-song-range', value);

async function barLine(page: Page, bar: number) {
  const box = (await page.locator(`[data-measure="${bar}"]`).first().boundingBox())!;
  return { x: box.x, y: box.y + box.height / 2 };
}

async function openMidiDialog(page: Page): Promise<void> {
  await page.getByTitle('File operations').hover();
  await page.getByRole('button', { name: 'Save as MIDI' }).click();
}

test('Save as MIDI offers the range and shows what will be written', async ({ page }) => {
  await openQa(page, [1, 2]);
  await openMidiDialog(page);
  const summary = page.locator('[data-export-summary]');
  await expect(page.getByRole('radio', { name: 'Whole song' })).toBeChecked();
  await expect(summary).toHaveText('Writes bars 1 to 4, 10 notes');
  await page.getByRole('radio', { name: 'Range, bars 2 to 2' }).check();
  await expect(summary).toContainText('Writes bars 2 to 2, ');
  const shown = Number((await summary.textContent())!.match(/(\d+) notes?$/)![1]);
  expect(shown).toBeLessThan(10);
  const download = midiDownload(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await noteOns(await download)).toBe(shown);
});

test('Loop creates a range from the selection or the whole song and can remove it', async ({ page }) => {
  await openQa(page, null);
  await expect(rangeMark(page)).toHaveCount(0);
  await openMidiDialog(page);
  await expect(page.getByRole('radio')).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel' }).click();

  await page.keyboard.press('l');
  await expect(loopButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expectRange(page, '0-7680');
  await page.getByRole('button', { name: 'Remove range' }).click();
  await expect(rangeMark(page)).toHaveCount(0);
  await expect(loopButton(page)).toHaveAttribute('aria-pressed', 'false');

  await page.locator('[data-part-id="qa-short-3"]').click();
  await loopButton(page).click();
  await expectRange(page, '1920-3840');
});

test('the range follows ruler gestures and handle drags and shows in the piano roll', async ({ page }) => {
  await openQa(page, null);
  await page.getByRole('button', { name: 'Quantize', exact: true }).click();
  const second = await barLine(page, 2);
  const fourth = await barLine(page, 4);
  await page.keyboard.down('Control');
  await page.mouse.click(second.x + 1, second.y);
  await page.keyboard.up('Control');
  await expectRange(page, '1920-3840');
  await page.keyboard.down('Alt');
  await page.mouse.click(fourth.x + 1, fourth.y);
  await page.keyboard.up('Alt');
  await expectRange(page, '1920-5760');

  const dragHandle = async (edge: 'start' | 'end', bar: number) => {
    const box = (await page.locator(`[data-range-handle="${edge}"]`).first().boundingBox())!;
    const target = await barLine(page, bar);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + 1, target.y, { steps: 5 });
    await page.mouse.up();
  };
  await dragHandle('start', 1);
  await expectRange(page, '0-5760');
  await dragHandle('end', 3);
  await expectRange(page, '0-3840');

  await page.locator('[data-part-id="qa-long-1"]').dblclick();
  await expect(page.locator('[data-note-pitch]').first()).toBeVisible();
  await expect(rangeMark(page)).toHaveCount(2);
  await expectRange(page, '0-3840');
});

test('the range is saved with the project and replaced with the next one', async ({ page }) => {
  await openQa(page, [1, 3]);
  await page.keyboard.press('Control+s');
  const download = page.waitForEvent('download', d => d.suggestedFilename().endsWith('.json'));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const saved = await readFile((await (await download).path())!);
  const project = JSON.parse(saved.toString());
  expect([project.version, project.exportRangeMeasureStart, project.exportRangeMeasureEnd]).toEqual([2, 1, 3]);
  expect('locatorStart' in project || 'locatorEnd' in project).toBe(false);

  const open = (buffer: Buffer) => page.locator('input[type=file][accept=".json,.zip"]')
    .setInputFiles({ name: 'next.json', mimeType: 'application/json', buffer });
  await open(Buffer.from(JSON.stringify({ ...project, exportRangeMeasureStart: null, exportRangeMeasureEnd: null })));
  await expect(rangeMark(page)).toHaveCount(0);
  await open(saved);
  await expectRange(page, '1920-5760');
});

test('the playhead stays inside the loop while playing', async ({ page }) => {
  await openQa(page, [0, 1]);
  await loopButton(page).click();
  await playButton(page).click();
  // 첫 재생은 샘플을 불러온 뒤에 움직이므로, 위치가 움직인 다음부터 관찰한다.
  await expect.poll(() => seconds(page), { timeout: 15_000 }).toBeGreaterThan(0);
  const samples: number[] = [];
  const until = Date.now() + 5_000;
  while (Date.now() < until) {
    samples.push(await seconds(page));
    await page.waitForTimeout(100);
  }
  await pauseButton(page).click();
  expect(Math.max(...samples)).toBeLessThanOrEqual(2);
  const wraps = samples.filter((time, i) => i > 0 && time < samples[i - 1]).length;
  expect(wraps).toBeGreaterThanOrEqual(2);
});
