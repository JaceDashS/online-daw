import { expect, type Page } from '@playwright/test';
import {
  clickRuler, controlClockReplies, delayAudioResume, holdClockRepliesFrom, pauseButton as pause,
  playButton as play, positionText, releaseClockReplies, seconds, stopButton as stop, waitForHeldReply,
} from './fixtures/clock';
import { importQaProject, test } from './fixtures/sequencer';

async function playPast(page: Page, target: number): Promise<void> {
  await play(page).click();
  // 첫 재생은 샘플을 불러온 뒤에 움직이므로 느린 실행에서는 기본 제한 5초가 모자란다.
  await expect.poll(() => seconds(page), { timeout: 15_000 }).toBeGreaterThan(target);
}

/** Stop을 누르고, Worker 응답이 늦은 동안과 도착한 뒤에 모두 처음 위치인지 확인한 다음 처음부터 다시 재생한다. */
async function expectStopAtStart(page: Page): Promise<void> {
  await holdClockRepliesFrom(page, 'stop');
  await stop(page).click();
  await waitForHeldReply(page);
  await expect(positionText(page)).toHaveText('0:00.00');
  await releaseClockReplies(page);
  await expect(positionText(page)).toHaveText('0:00.00');

  await playPast(page, 0.2);
  expect(await seconds(page)).toBeLessThan(1.5);
}

test.beforeEach(async ({ page }) => {
  await controlClockReplies(page);
  await importQaProject(page);
});

test('returns to the start when Stop follows play', async ({ page }) => {
  await playPast(page, 2);
  await expectStopAtStart(page);
});

test('keeps the position on pause and returns to the start when Stop follows it', async ({ page }) => {
  await playPast(page, 2);
  await pause(page).click();
  const paused = await seconds(page);
  await page.waitForTimeout(300);
  expect(Math.abs(await seconds(page) - paused)).toBeLessThan(0.1);
  await expectStopAtStart(page);
});

test('returns to the start when Stop follows a jump past the song end during playback', async ({ page }) => {
  await playPast(page, 0.2);
  const ruler = page.locator('[class*="rulerContent"]').first();
  const box = (await ruler.boundingBox())!;
  const viewportWidth = page.viewportSize()!.width;
  await ruler.click({ position: { x: Math.min(box.width, viewportWidth - box.x) - 20, y: box.height / 2 } });
  await expect.poll(() => seconds(page)).toBeGreaterThan(8);
  await expectStopAtStart(page);
});

test('returns to the start when Stop is pressed while playback is still preparing', async ({ page }) => {
  await clickRuler(page, 300);
  await expect.poll(() => seconds(page)).toBeGreaterThan(1);
  await delayAudioResume(page);
  await play(page).click();
  await expectStopAtStart(page);
});
