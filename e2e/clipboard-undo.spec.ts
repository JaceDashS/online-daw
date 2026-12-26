import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { importQaProject, qaProject, test, trackHeader } from './fixtures/sequencer';

const parts = (page: Page) => page.locator('[data-part-id]');
const notes = (page: Page) => page.locator('[data-note-pitch]');
const bar = (page: Page, pitch: number) => page.locator(`[data-velocity-pitch="${pitch}"]`);
const bpm = (page: Page) => page.locator('input[inputmode="numeric"]').first();

async function openPart(page: Page, partId: string) {
  await page.locator(`[data-part-id="${partId}"]`).dblclick();
  await expect(notes(page).first()).toBeAttached();
  await notes(page).first().scrollIntoViewIfNeeded();
}

test.beforeEach(async ({ page }) => {
  await importQaProject(page);
  await expect(parts(page)).toHaveCount(4);
});

test('selects, copies, cuts, pastes and duplicates parts with one undo step each', async ({ page }) => {
  for (const [keys, count, undone] of [
    [['Control+a', 'Control+c', 'Control+v'], 8, 4],
    [['Control+a', 'Control+d'], 8, 4],
    [['Control+a', 'Control+x'], 0, 4],
  ] as const) {
    for (const key of keys) await page.keyboard.press(key);
    await expect(parts(page)).toHaveCount(count);
    await page.keyboard.press('Control+z');
    await expect(parts(page)).toHaveCount(undone);
  }
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+x');
  await page.keyboard.press('Control+v');
  await expect(parts(page)).toHaveCount(4);
});

test('leaves copy and paste in a text field to the browser', async ({ page }) => {
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  await trackHeader(page, 'QA Piano').getByText('QA Piano', { exact: true }).dblclick();
  const input = page.getByRole('textbox', { name: 'Track name', exact: true });
  await input.press('Control+a');
  await input.press('Control+c');
  await input.press('End');
  await input.press('Control+v');
  await expect(input).toHaveValue('QA PianoQA Piano');
  await expect(parts(page)).toHaveCount(4);
});

test('brings the copy of a long part into view with the toolbar button', async ({ page }) => {
  // 기본 화면에 복사본이 들어오지 않도록 파트를 늘린다.
  const project = JSON.parse(readFileSync(qaProject, 'utf8'));
  project.midiParts.find((part: { id: string }) => part.id === 'qa-long-1').durationTicks = 61440;
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({
    name: 'long.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await page.locator('[data-part-id="qa-long-1"]').click();
  // 파트 위에 포인터가 남으면 버튼이 눌리지 않으므로 먼저 치운다.
  await page.mouse.move(5, 5);
  await page.locator('[class*="buttonWrapper"]').filter({ hasText: /^Duplicate$/ }).click();
  // 화면 밖의 파트는 그려지지 않으므로 개수 대신 복사본이 보이는지만 본다.
  await expect(page.locator('[data-part-id^="part-"]')).toBeInViewport();
});

test('copies notes between parts and keeps the clipboard', async ({ page }) => {
  await openPart(page, 'qa-short-1');
  await expect(notes(page)).toHaveCount(2);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+x');
  await expect(notes(page)).toHaveCount(0);
  await page.keyboard.press('Control+v');
  await expect(notes(page)).toHaveCount(2);
  await page.locator('[class*="midiEditorOverlay"] button[class*="closeButton"]').click();
  await openPart(page, 'qa-short-2');
  await expect(notes(page)).toHaveCount(2);
  await page.keyboard.press('Control+v');
  await expect(notes(page)).toHaveCount(4);
  await page.keyboard.press('Control+z');
  await expect(notes(page)).toHaveCount(2);
});

test('brings a deleted track back with its parts, and redoes the deletion', async ({ page }) => {
  await trackHeader(page, 'QA Piano').getByTitle('Delete Track', { exact: true }).click();
  await expect(parts(page)).toHaveCount(1);
  await expect(page.getByText('Track deleted. Press Ctrl+Z to bring it back.')).toBeVisible();
  for (let round = 0; round < 2; round++) {
    await page.keyboard.press('Control+z');
    await expect(parts(page)).toHaveCount(4);
    await expect(trackHeader(page, 'QA Piano')).toBeVisible();
    await page.keyboard.press('Control+y');
    await expect(parts(page)).toHaveCount(1);
  }
});

test('undoes a volume drag and a typed tempo in one step each', async ({ page }) => {
  const showMixer = page.getByTitle('Show Mixer', { exact: true });
  if (await showMixer.isVisible()) await showMixer.click();
  const slider = page.locator('[data-mixer-channel="qa-track-1"] input[class*="verticalSlider"]');
  const before = await slider.inputValue();
  const tempo = await bpm(page).inputValue();
  await bpm(page).fill('90');
  await bpm(page).press('Enter');
  await expect(bpm(page)).toHaveValue('90');

  const box = (await slider.boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + box.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(x, box.y + box.height * 0.8, { steps: 10 });
  await page.mouse.up();
  await expect(slider).not.toHaveValue(before);

  await page.keyboard.press('Control+z');
  await expect(slider).toHaveValue(before);
  await expect(bpm(page)).toHaveValue('90');
  await page.keyboard.press('Control+z');
  await expect(bpm(page)).toHaveValue(tempo);
});

test('drags the velocity of the selected notes together', async ({ page }) => {
  await openPart(page, 'qa-short-1');
  const expectVelocities = async (first: number, second: number) => {
    await expect(bar(page, 60)).toHaveAttribute('data-velocity', String(first));
    await expect(bar(page, 64)).toHaveAttribute('data-velocity', String(second));
  };
  const grab = async (pitch: number) => {
    const box = (await bar(page, pitch).boundingBox())!;
    const point = { x: box.x + box.width / 2, y: Math.round(box.y + 3) };
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    return point;
  };

  await page.keyboard.press('Control+a');
  const start = await grab(60);
  await page.mouse.move(start.x, start.y - 200, { steps: 4 });
  await expectVelocities(127, 127);
  await expect(page.getByRole('status').filter({ hasText: 'C4: 127 (2 notes)' })).toBeVisible();
  // 놓기 전에 되돌아오면 차이가 되살아난다.
  await page.mouse.move(start.x, start.y, { steps: 4 });
  await expectVelocities(96, 88);
  await page.mouse.move(start.x, start.y + 20, { steps: 4 });
  await page.mouse.up();
  const first = Number(await bar(page, 60).getAttribute('data-velocity'));
  expect(first).toBeLessThan(96);
  await expectVelocities(first, first - 8);
  await page.keyboard.press('Control+z');
  await expectVelocities(96, 88);

  // 선택하지 않은 노트의 막대는 그 노트만 바꾼다.
  await page.locator('[class*="midiEditorOverlay"] button[class*="closeButton"]').click();
  await openPart(page, 'qa-short-1');
  const single = await grab(64);
  await page.mouse.move(single.x, single.y + 20, { steps: 4 });
  await page.mouse.up();
  await expect(bar(page, 60)).toHaveAttribute('data-velocity', '96');
  await expect(bar(page, 64)).not.toHaveAttribute('data-velocity', '88');
});
