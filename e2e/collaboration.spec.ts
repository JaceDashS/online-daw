import { expect, test, type Page } from '@playwright/test';
import { appOrigin } from './fixtures/origins';
import { importQaProject, trackHeader } from './fixtures/sequencer';
import { createSignalingFixture } from './fixtures/signaling';

async function renameTrack(page: Page, previous: string, next: string): Promise<void> {
  const header = trackHeader(page, previous);
  await header.getByText(previous, { exact: true }).dblclick();
  const input = page.getByRole('textbox', { name: 'Track name', exact: true });
  await input.fill(next);
  await input.press('Enter');
  await expect(trackHeader(page, next)).toBeVisible();
}

test('shares snapshots and live edits over native WebRTC while keeping mute and solo local', async ({ browser }) => {
  const options = { baseURL: appOrigin, viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' } as const;
  const hostContext = await browser.newContext(options);
  const guestContext = await browser.newContext(options);
  const signaling = createSignalingFixture();
  try {
    await signaling.install(hostContext);
    await signaling.install(guestContext);
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    await importQaProject(host);
    await host.getByTitle('Add Track', { exact: true }).click();
    await renameTrack(host, 'Track Control 4', 'Host snapshot track');
    await guest.goto('/');
    await expect(guest.locator('[data-part-id]').first()).toBeVisible();
    await expect(trackHeader(guest, 'Host snapshot track')).toHaveCount(0);

    await host.getByTitle('Collaboration', { exact: true }).hover();
    await host.getByTitle('Start hosting a new session', { exact: true }).click();
    await host.getByTitle('Room participants', { exact: true }).click();
    await host.getByTitle('Allow participants to join for 1 minute', { exact: true }).click();
    await host.getByTitle('Room participants', { exact: true }).click();
    await guest.getByTitle('Collaboration', { exact: true }).hover();
    await guest.getByTitle('Join an existing session', { exact: true }).click();
    await guest.getByPlaceholder('0000').fill(signaling.roomCode);
    await guest.getByTitle('Join', { exact: true }).click();
    await expect(trackHeader(guest, 'QA Piano')).toBeVisible({ timeout: 12_000 });
    await expect(trackHeader(guest, 'Host snapshot track')).toBeVisible();

    await trackHeader(guest, 'QA Piano').getByTitle('Mute', { exact: true }).click();
    await guest.getByTitle('Add Track', { exact: true }).click();
    await renameTrack(guest, 'Track Control 5', 'Guest live track');
    await expect(trackHeader(host, 'Guest live track')).toBeVisible();
    await expect(trackHeader(host, 'QA Piano').getByTitle('Mute', { exact: true })).toBeVisible();

    await trackHeader(host, 'QA Long Part').getByTitle('Solo', { exact: true }).click();
    await renameTrack(host, 'Host snapshot track', 'Host live track');
    await expect(trackHeader(guest, 'Host live track')).toBeVisible();
    await expect(trackHeader(host, 'QA Piano').getByTitle('Mute (Auto)', { exact: true })).toBeVisible();
    await expect(trackHeader(guest, 'QA Piano').getByTitle('Mute (Manual)', { exact: true })).toBeVisible();
    await expect(trackHeader(guest, 'Guest live track').getByTitle('Mute', { exact: true })).toBeVisible();
    signaling.assertExpectedMessages();
  } finally {
    await Promise.all([guestContext.close(), hostContext.close()]);
  }
});
