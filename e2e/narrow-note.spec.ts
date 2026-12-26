import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { qaProject, test } from './fixtures/sequencer';

// 32마디 파트를 기본 배율로 열면 8분음표(240틱)의 폭은 약 5px이다.
const PART_TICKS = 61440;

type Note = { note: number; startTick: number; durationTicks: number };

const note = (page: Page, pitch: number) => page.locator(`[data-note-pitch="${pitch}"]`);

async function openPart(page: Page, notes: Note[]) {
  const project = JSON.parse(readFileSync(qaProject, 'utf8'));
  const part = project.midiParts.find((item: { id: string }) => item.id === 'qa-short-1');
  Object.assign(part, { durationTicks: PART_TICKS, notes: notes.map(item => ({ velocity: 96, channel: 0, ...item })) });
  project.midiParts = [part];
  await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({ name: 'narrow.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)) });
  await page.locator('[data-part-id="qa-short-1"]').dblclick();
  await note(page, notes[0].note).first().scrollIntoViewIfNeeded();
}

/** 화면 좌표에서 실제로 보이는 커서를 읽는다. */
const cursorAt = (page: Page, x: number, y: number) =>
  page.evaluate(([px, py]) => getComputedStyle(document.elementFromPoint(px, py)!).cursor, [x, y]);

async function boxOf(page: Page, pitch: number) {
  const box = (await note(page, pitch).boundingBox())!;
  return { ...box, right: box.x + box.width, // Chrome은 마우스 좌표를 정수 픽셀로 전달한다.
    middle: Math.round(box.x + box.width / 2), centerY: box.y + box.height / 2 };
}

async function drag(page: Page, fromX: number, y: number, deltaX: number) {
  await page.mouse.move(fromX, y);
  await page.mouse.down();
  await page.mouse.move(fromX + deltaX, y, { steps: 8 });
  await page.mouse.up();
}

const expectNote = async (page: Page, pitch: number, start: number, duration: number) => {
  await expect(note(page, pitch)).toHaveAttribute('data-note-start', String(start));
  await expect(note(page, pitch)).toHaveAttribute('data-note-duration', String(duration));
};

// 폭 약 2px, 5px, 8px, 12px, 40px
for (const duration of [100, 240, 400, 600, 1920]) {
  test(`the middle of a ${duration} tick note selects and moves it and its ends resize it`, async ({ page }) => {
    await openPart(page, [
      { note: 60, startTick: 7680, durationTicks: duration },
      { note: 64, startTick: 15360, durationTicks: duration },
    ]);
    const first = await boxOf(page, 60);
    const second = await boxOf(page, 64);

    // 가운데를 누르면 선택되고, 방향키가 선택한 노트만 옮긴다.
    await page.mouse.move(first.middle, first.centerY);
    expect(await cursorAt(page, first.middle, first.centerY)).toMatch(/^(pointer|grab)$/);
    await page.mouse.click(first.middle, first.centerY);
    await page.keyboard.down('Control');
    await page.mouse.click(second.middle, second.centerY);
    await page.keyboard.up('Control');
    await page.keyboard.press('ArrowRight');
    await expectNote(page, 60, 8160, duration);
    await expectNote(page, 64, 15840, duration);
    await page.keyboard.press('Control+z');

    // 가운데를 끌면 길이를 유지한 채 옮겨진다.
    await page.mouse.click(second.x, first.y - 60);
    await page.mouse.move(first.middle, first.centerY);
    await page.mouse.down();
    // 끌기 임계값을 넘기 전에 핸들을 지나도 이동 중에는 크기 조절 커서가 남지 않는다.
    for (const deltaX of [2, 40, 100]) await page.mouse.move(first.middle + deltaX, first.centerY);
    await expect.poll(() => cursorAt(page, first.middle + 100, first.centerY)).not.toBe('ew-resize');
    await page.mouse.up();
    await expect.poll(async () => Number(await note(page, 60).getAttribute('data-note-start'))).toBeGreaterThan(7680);
    await expect(note(page, 60)).toHaveAttribute('data-note-duration', String(duration));
    await page.keyboard.press('Control+z');
    await expectNote(page, 60, 7680, duration);
    await page.mouse.click(second.x, first.y - 60);

    // 바깥쪽 핸들은 커서와 동작이 같다.
    for (const x of [first.x - 2, first.right + 2]) {
      await page.mouse.move(x, first.centerY);
      await expect.poll(() => cursorAt(page, x, first.centerY)).toBe('ew-resize');
    }
    await drag(page, first.right + 2, first.centerY, 100);
    await expect.poll(async () => Number(await note(page, 60).getAttribute('data-note-duration'))).toBeGreaterThan(duration);
    await expect(note(page, 60)).toHaveAttribute('data-note-start', '7680');
    await page.keyboard.press('Control+z');
    await expectNote(page, 60, 7680, duration);
    await page.mouse.click(second.x, first.y - 60);
    await drag(page, first.x - 2, first.centerY, -100);
    await expect.poll(async () => Number(await note(page, 60).getAttribute('data-note-start'))).toBeLessThan(7680);
    const start = Number(await note(page, 60).getAttribute('data-note-start'));
    await expect(note(page, 60)).toHaveAttribute('data-note-duration', String(7680 + duration - start));
  });
}

test('touching narrow notes keep their own ends', async ({ page }) => {
  await openPart(page, [
    { note: 60, startTick: 7680, durationTicks: 480 },
    { note: 60, startTick: 8160, durationTicks: 480 },
  ]);
  const notes = page.locator('[data-note-pitch="60"]');
  const second = (await notes.nth(1).boundingBox())!;
  const y = second.y + second.height / 2;
  // 뒤 노트의 왼쪽 끝 안쪽은 앞 노트의 바깥 핸들이 가져가지 않는다.
  await drag(page, second.x + 1, y, 100);
  await expect(notes.nth(0)).toHaveAttribute('data-note-duration', '480');
  await expect.poll(async () => Number(await notes.nth(1).getAttribute('data-note-start'))).toBeGreaterThan(8160);
});

for (const duration of [100, 240, 400, 600, 1920]) {
  test(`split and draw modes work on a ${duration} tick note`, async ({ page }) => {
    await openPart(page, [{ note: 60, startTick: 7680, durationTicks: duration }]);
    const first = await boxOf(page, 60);
    await page.keyboard.press('3');
    await page.mouse.click(first.middle, first.centerY);
    await expect(note(page, 60)).toHaveCount(2);
    await page.keyboard.press('Control+z');
    await expect(note(page, 60)).toHaveCount(1);
    await page.keyboard.press('1');
    // Alt를 누른 채 노트 옆 빈 레인에서 끌면 크기 조절 대신 새 노트를 그린다.
    await page.keyboard.down('Alt');
    await drag(page, first.right + 2, first.centerY, 60);
    await page.keyboard.up('Alt');
    await expect(note(page, 60)).toHaveCount(2);
    await expect(note(page, 60).first()).toHaveAttribute('data-note-duration', String(duration));
  });
}
