import { expect, type Browser, type Page } from '@playwright/test';
import {
  clickRuler, controlClockReplies, delayAudioResume, expectAdvancing, holdClockRepliesFrom,
  pauseButton, playButton, positionText, releaseClockReplies, seconds, stopButton, waitForHeldReply,
} from './fixtures/clock';
import { appOrigin } from './fixtures/origins';
import { importQaProject, test, trackHeader } from './fixtures/sequencer';
import { createSignalingFixture } from './fixtures/signaling';

/** Worker가 저장한 위치보다 앞선 시각을 늦게 알리는 상황. 사용자 시킹 판정 기준(20ms)보다 크다. */
const lateBy = 0.05;

async function playFor(page: Page, duration = 0.8): Promise<void> {
  await playButton(page).click();
  const from = await seconds(page);
  // 첫 재생은 샘플을 불러온 뒤에 움직이므로 느린 실행에서는 기본 제한 5초가 모자란다.
  await expect.poll(() => seconds(page), { timeout: 15_000 }).toBeGreaterThan(from + duration);
}

async function pauseWithLateReply(page: Page, pause = () => pauseButton(page).click()): Promise<void> {
  await holdClockRepliesFrom(page, 'pause');
  await pause();
  await waitForHeldReply(page);
}

test.describe('local transport', () => {
  test.beforeEach(async ({ page }) => {
    await controlClockReplies(page);
    await importQaProject(page);
  });

  test('keeps the paused position and resumes after a late pause reply', async ({ page }) => {
    await playFor(page);
    await pauseWithLateReply(page);
    const paused = await positionText(page).textContent();
    await releaseClockReplies(page, lateBy);
    await page.waitForTimeout(200);
    await expect(positionText(page)).toHaveText(paused!);

    await playButton(page).click();
    await expectAdvancing(page);
  });

  test('resumes when Play is pressed before the pause reply arrives', async ({ page }) => {
    await playFor(page);
    await pauseWithLateReply(page);
    await playButton(page).click();
    await releaseClockReplies(page, lateBy);
    await expectAdvancing(page);
  });

  test('resumes through several rounds', async ({ page }) => {
    await playButton(page).click();
    for (let round = 0; round < 5; round++) {
      await expectAdvancing(page);
      await pauseWithLateReply(page);
      await releaseClockReplies(page, lateBy);
      await playButton(page).click();
    }
    await expectAdvancing(page);
  });

  for (const replyFirst of [true, false]) {
    test(`plays from a seek made while paused, ${replyFirst ? 'after' : 'before'} the pause reply`, async ({ page }) => {
      await playFor(page);
      await pauseWithLateReply(page);
      if (replyFirst) await releaseClockReplies(page, lateBy);
      await clickRuler(page, 300);
      await expect.poll(() => seconds(page)).toBeGreaterThan(3);
      const target = await positionText(page).textContent();
      if (!replyFirst) await releaseClockReplies(page, lateBy);
      await page.waitForTimeout(200);
      await expect(positionText(page)).toHaveText(target!);

      await playButton(page).click();
      await expectAdvancing(page);
    });
  }

  test('resumes when toggled with the Space key', async ({ page }) => {
    await playFor(page);
    for (let round = 0; round < 3; round++) {
      await pauseWithLateReply(page, () => page.keyboard.press('Space'));
      await releaseClockReplies(page, lateBy);
      await page.keyboard.press('Space');
      await expectAdvancing(page);
    }
  });

  test('plays from a seek made while playback is still preparing', async ({ page }) => {
    await delayAudioResume(page);
    await playButton(page).click();
    await clickRuler(page, 300);
    await expect.poll(() => seconds(page)).toBeGreaterThan(3);
    await expectAdvancing(page);
  });
});

async function joinedPages(browser: Browser): Promise<{ host: Page; guest: Page; close: () => Promise<void> }> {
  const options = { baseURL: appOrigin, viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' } as const;
  const hostContext = await browser.newContext(options);
  const guestContext = await browser.newContext(options);
  const signaling = createSignalingFixture();
  await signaling.install(hostContext);
  await signaling.install(guestContext);
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  await controlClockReplies(guest);
  await importQaProject(host);
  await guest.goto('/');
  await expect(guest.locator('[data-part-id]').first()).toBeVisible();

  await host.getByTitle('Collaboration', { exact: true }).hover();
  await host.getByTitle('Start hosting a new session', { exact: true }).click();
  await host.getByTitle('Room participants', { exact: true }).click();
  await host.getByTitle('Allow participants to join for 1 minute', { exact: true }).click();
  await host.getByTitle('Room participants', { exact: true }).click();
  await guest.getByTitle('Collaboration', { exact: true }).hover();
  await guest.getByTitle('Join an existing session', { exact: true }).click();
  await guest.getByPlaceholder('0000').fill(signaling.roomCode);
  await guest.getByTitle('Join', { exact: true }).click();
  await expect(trackHeader(guest, 'QA Piano')).toBeVisible({ timeout: 30_000 });
  return { host, guest, close: async () => { await hostContext.close(); await guestContext.close(); } };
}

test('follows a partner through pause, play and stop when clock replies are late', async ({ browser }) => {
  test.setTimeout(120_000);
  const { host, guest, close } = await joinedPages(browser);
  try {
    await playFor(host);
    await expectAdvancing(guest);

    // 상대의 일시정지 뒤 상대가 다시 재생한다.
    await pauseWithLateReply(guest, () => pauseButton(host).click());
    await releaseClockReplies(guest, lateBy);
    await playButton(host).click();
    await expectAdvancing(guest);

    // 상대의 일시정지 뒤 이쪽에서 다시 재생한다.
    await pauseWithLateReply(guest, () => pauseButton(host).click());
    await releaseClockReplies(guest, lateBy);
    await playButton(guest).click();
    await expectAdvancing(guest);

    // 상대의 정지는 Worker 응답을 기다리지 않고 처음 위치를 보여 준다.
    await holdClockRepliesFrom(guest, 'stop');
    await stopButton(host).click();
    await waitForHeldReply(guest);
    await expect(positionText(guest)).toHaveText('0:00.00');
    await releaseClockReplies(guest);
    await expect(positionText(guest)).toHaveText('0:00.00');
  } finally {
    await close();
  }
});
