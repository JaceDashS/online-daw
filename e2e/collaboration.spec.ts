import { expect, test, type Page } from '@playwright/test';
import { appOrigin } from './fixtures/origins';
import { importQaProject, qaProject, trackHeader } from './fixtures/sequencer';
import { createSignalingFixture } from './fixtures/signaling';

// 브라우저가 드물게 연결을 완성하지 못하면 앱이 15초 뒤 다시 시도하므로, 그 회복까지 기다린다.
const joinTimeout = 30_000;
test.describe.configure({ timeout: 120_000 });

async function renameTrack(page: Page, previous: string, next: string): Promise<void> {
  const header = trackHeader(page, previous);
  const input = page.getByRole('textbox', { name: 'Track name', exact: true });
  // 샘플 로딩 화면이 두 번째 클릭을 가로막을 수 있다.
  await expect(async () => {
    await header.getByText(previous, { exact: true }).dblclick({ timeout: 5_000 });
    await expect(input).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: joinTimeout });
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
    await host.getByRole('button', { name: 'Instrument', exact: true }).click();
    await renameTrack(host, 'Track Control 4', 'Host snapshot track');
    await guest.goto('/');
    await expect(guest.locator('[data-part-id]').first()).toBeVisible();
    await expect(trackHeader(guest, 'Host snapshot track')).toHaveCount(0);

    await host.getByTitle('Collaboration', { exact: true }).hover();
    await host.getByTitle('Start hosting a new session', { exact: true }).click();
    await host.getByTitle('Allow participants to join for 1 minute', { exact: true }).click();
    await host.getByTitle('Room participants', { exact: true }).click();
    await guest.getByTitle('Collaboration', { exact: true }).hover();
    await guest.getByTitle('Join an existing session', { exact: true }).click();
    await guest.getByPlaceholder('0000').fill(signaling.roomCode);
    // Fail one negotiation after signaling has accepted the guest, then retry in place.
    await guest.evaluate(() => {
      const createOffer = RTCPeerConnection.prototype.createOffer;
      RTCPeerConnection.prototype.createOffer = (): Promise<never> => {
        RTCPeerConnection.prototype.createOffer = createOffer;
        return Promise.reject(new Error('First offer failed'));
      };
    });
    await guest.getByTitle('Join', { exact: true }).click();
    await expect(guest.getByText('First offer failed', { exact: true })).toBeVisible();
    await guest.getByTitle('Join', { exact: true }).click();
    await expect(trackHeader(guest, 'QA Piano')).toBeVisible({ timeout: joinTimeout });
    await expect(trackHeader(guest, 'Host snapshot track')).toBeVisible();

    await trackHeader(guest, 'QA Piano').getByTitle('Mute', { exact: true }).click();
    await guest.getByTitle('Add Track', { exact: true }).click();
    await guest.getByRole('button', { name: 'Instrument', exact: true }).click();
    await renameTrack(guest, 'Track Control 5', 'Guest live track');
    await expect(trackHeader(host, 'Guest live track')).toBeVisible();
    await expect(trackHeader(host, 'QA Piano').getByTitle('Mute', { exact: true })).toBeVisible();

    await trackHeader(host, 'QA Long Part').getByTitle('Solo', { exact: true }).click();
    await renameTrack(host, 'Host snapshot track', 'Host live track');
    await expect(trackHeader(guest, 'Host live track')).toBeVisible();
    await expect(trackHeader(host, 'QA Piano').getByTitle('Mute (Auto)', { exact: true })).toBeVisible();
    await expect(trackHeader(guest, 'QA Piano').getByTitle('Mute (Manual)', { exact: true })).toBeVisible();
    await expect(trackHeader(guest, 'Guest live track').getByTitle('Mute', { exact: true })).toBeVisible();
    for (const page of [host, guest]) {
      await page.locator('input[accept=".json,.zip"]').setInputFiles(qaProject);
      await expect(page.getByText(/leave.*session/i)).toBeVisible();
      await expect(trackHeader(page, 'Guest live track')).toBeVisible();
    }

    // Format 0, one quarter note on a track named "Duet".
    await guest.locator('input[accept=".mid,.midi"]').setInputFiles({
      name: 'duet.mid',
      mimeType: 'audio/midi',
      buffer: Buffer.from('4d546864000000060000000101e04d54726b0000001500ff03044475657400903c608360803c0000ff2f00', 'hex'),
    });
    await expect(guest.getByRole('button', { name: 'Import', exact: true })).toBeVisible();
    await expect(guest.getByText('Start as new project')).toBeHidden();
    await guest.getByLabel('Start from track:').selectOption('6');
    await guest.getByRole('button', { name: 'Import', exact: true }).click();
    for (const page of [guest, host]) {
      await expect(trackHeader(page, 'Duet')).toBeVisible();
      await expect(page.locator('[data-part-id^="part-"]')).toHaveCount(1);
      await expect(trackHeader(page, 'Host live track')).toBeVisible();
    }

    await guest.getByTitle('Room participants', { exact: true }).click();
    await guest.getByTitle('Leave session', { exact: true }).click();
    await guest.locator('input[accept=".json,.zip"]').setInputFiles(qaProject);
    await expect(trackHeader(guest, 'Duet')).toHaveCount(0);
    await expect(trackHeader(host, 'Duet')).toBeVisible();
    await guest.getByTitle('Collaboration', { exact: true }).hover();
    await guest.getByTitle('Join an existing session', { exact: true }).click();
    await guest.getByPlaceholder('0000').fill(signaling.roomCode);
    await guest.getByTitle('Join', { exact: true }).click();
    await expect(trackHeader(guest, 'Duet')).toBeVisible({ timeout: joinTimeout });
    await renameTrack(host, 'Duet', 'Rejoined duet');
    await expect(trackHeader(guest, 'Rejoined duet')).toBeVisible();
    await host.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(guest.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await host.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(guest.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
    signaling.assertExpectedMessages();
  } finally {
    await Promise.all([guestContext.close(), hostContext.close()]);
  }
});

async function hostAndJoin(host: Page, guest: Page, code: string): Promise<void> {
  if (host.url() === 'about:blank') await host.goto('/');
  await host.getByTitle('Collaboration', { exact: true }).hover();
  await host.getByTitle('Start hosting a new session', { exact: true }).click();
  await host.getByTitle('Allow participants to join for 1 minute', { exact: true }).click();
  await guest.goto('/');
  await guest.getByTitle('Collaboration', { exact: true }).hover();
  await guest.getByTitle('Join an existing session', { exact: true }).click();
  await guest.getByPlaceholder('0000').fill(code);
  await guest.getByTitle('Join', { exact: true }).click();
}

test('keeps the toolbars consistent after a link drop and after the host ends the room', async ({ browser }) => {
  const options = { baseURL: appOrigin, viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' } as const;
  const hostContext = await browser.newContext(options);
  const guestContext = await browser.newContext(options);
  const signaling = createSignalingFixture();
  try {
    await signaling.install(hostContext);
    await signaling.install(guestContext);
    await hostContext.addInitScript(() => {
      const Peer = window.RTCPeerConnection;
      const peers: RTCPeerConnection[] = [];
      Object.assign(window, { testPeers: peers });
      window.RTCPeerConnection = class extends Peer {
        constructor(configuration?: RTCConfiguration) {
          super(configuration);
          peers.push(this);
        }
      };
    });
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    await hostAndJoin(host, guest, signaling.roomCode);
    await expect(host.getByText('Participants (2/4)')).toBeVisible();

    await expect.poll(() => host.evaluate(() =>
      (window as unknown as { testPeers: RTCPeerConnection[] }).testPeers.at(-1)?.connectionState), { timeout: joinTimeout }).toBe('connected');

    // A short network drop must not remove the guest from the host list for good.
    await host.evaluate(() => {
      const peer = (window as unknown as { testPeers: RTCPeerConnection[] }).testPeers.at(-1)!;
      for (const state of ['disconnected', 'connected']) {
        Object.defineProperty(peer, 'connectionState', { configurable: true, get: () => state });
        peer.dispatchEvent(new Event('connectionstatechange'));
      }
    });
    await expect(host.getByText('Participants (2/4)')).toBeVisible();

    await host.getByTitle('Stop hosting', { exact: true }).click();
    await expect(guest.getByText('The host has ended the session', { exact: true })).toBeVisible();
    await guest.locator('input[accept=".json,.zip"]').setInputFiles(qaProject);
    await expect(trackHeader(guest, 'QA Piano')).toBeVisible();
  } finally {
    await Promise.all([guestContext.close(), hostContext.close()]);
  }
});

test('keeps a guest session through a peer retry and ends it when retries are used up', async ({ browser }) => {
  const options = { baseURL: appOrigin, viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' } as const;
  const hostContext = await browser.newContext(options);
  const guestContext = await browser.newContext(options);
  const signaling = createSignalingFixture();
  try {
    await signaling.install(hostContext);
    await signaling.install(guestContext);
    await guestContext.addInitScript(() => {
      const Peer = window.RTCPeerConnection;
      const createOffer = Peer.prototype.createOffer;
      const peers: RTCPeerConnection[] = [];
      Object.assign(window, {
        testPeers: peers,
        failOffers: (fail: boolean) => {
          Peer.prototype.createOffer = fail
            ? (): Promise<never> => Promise.reject(new Error('Offer blocked'))
            : createOffer;
        },
      });
      window.RTCPeerConnection = class extends Peer {
        constructor(configuration?: RTCConfiguration) {
          super(configuration);
          peers.push(this);
        }
      };
    });
    type TestWindow = Window & { testPeers: RTCPeerConnection[]; failOffers(fail: boolean): void };
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    await importQaProject(host);
    await hostAndJoin(host, guest, signaling.roomCode);
    await expect(trackHeader(guest, 'QA Piano')).toBeVisible({ timeout: joinTimeout });
    const peerState = () => guest.evaluate(() => (window as unknown as TestWindow).testPeers.at(-1)?.connectionState);
    const failPeer = () => guest.evaluate(() => {
      const peer = (window as unknown as TestWindow).testPeers.at(-1)!;
      Object.defineProperty(peer, 'connectionState', { configurable: true, get: () => 'failed' });
      peer.dispatchEvent(new Event('connectionstatechange'));
    });

    // One successful retry: the guest stays in the room and receives new host edits.
    await expect.poll(peerState).toBe('connected');
    const firstPeers = await guest.evaluate(() => (window as unknown as TestWindow).testPeers.length);
    await failPeer();
    await expect.poll(() => guest.evaluate(() => (window as unknown as TestWindow).testPeers.length)).toBe(firstPeers + 1);
    await expect.poll(peerState, { timeout: joinTimeout }).toBe('connected');
    await expect(guest.getByTitle('Room participants', { exact: true })).toBeVisible();
    await renameTrack(host, 'QA Piano', 'After retry');
    await expect(trackHeader(guest, 'After retry')).toBeVisible({ timeout: joinTimeout });

    // All retries fail: the session ends once and the guest can open files and join again.
    await guest.evaluate(() => (window as unknown as TestWindow).failOffers(true));
    await failPeer();
    await expect(guest.getByText('Host disconnected', { exact: true })).toBeVisible({ timeout: 20_000 });
    await guest.evaluate(() => (window as unknown as TestWindow).failOffers(false));
    await guest.locator('input[accept=".json,.zip"]').setInputFiles(qaProject);
    await expect(trackHeader(guest, 'QA Piano')).toBeVisible();
    await guest.getByTitle('Collaboration', { exact: true }).hover();
    await guest.getByTitle('Join an existing session', { exact: true }).click();
    await guest.getByPlaceholder('0000').fill(signaling.roomCode);
    await guest.getByTitle('Join', { exact: true }).click();
    await expect(trackHeader(guest, 'After retry')).toBeVisible({ timeout: joinTimeout });

    // Leaving while a retry is pending ends the session without another attempt.
    await expect.poll(peerState).toBe('connected');
    await guest.getByTitle('Room participants', { exact: true }).click();
    const count = await guest.evaluate(() => (window as unknown as TestWindow).testPeers.length);
    await failPeer();
    await guest.getByTitle('Leave session', { exact: true }).click();
    await expect(guest.getByTitle('Collaboration', { exact: true })).toBeVisible();
    await guest.waitForTimeout(2000);
    expect(await guest.evaluate(() => (window as unknown as TestWindow).testPeers.length)).toBe(count);
  } finally {
    await Promise.all([guestContext.close(), hostContext.close()]);
  }
});

test('keeps connected guests when the lost room cannot be recreated', async ({ browser }) => {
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
    await hostAndJoin(host, guest, signaling.roomCode);
    await expect(trackHeader(guest, 'QA Piano')).toBeVisible({ timeout: joinTimeout });
    await expect(host.getByText('Participants (2/4)')).toBeVisible();

    await signaling.loseRoomAndRateLimit();
    const warning = host.getByText('The room code no longer works, so new participants cannot join. Connected participants can continue.', { exact: true });
    await expect(warning).toBeVisible({ timeout: joinTimeout });
    await expect(host.getByTitle('Room participants', { exact: true })).toHaveText('No code');
    await expect(host.getByTitle('Allow participants to join for 1 minute', { exact: true })).toBeDisabled();
    await expect(host.getByText('Participants (2/4)')).toBeVisible();
    await renameTrack(host, 'QA Piano', 'Still synced');
    await expect(trackHeader(guest, 'Still synced')).toBeVisible();

    await host.getByTitle('Room participants', { exact: true }).click();
    await host.getByTitle('Stop hosting', { exact: true }).click();
    await expect(guest.getByText('The host has ended the session', { exact: true })).toBeVisible();
    await expect(guest.getByTitle('Collaboration', { exact: true })).toBeVisible();
    await expect(host.getByTitle('Collaboration', { exact: true })).toBeVisible();
    signaling.assertExpectedMessages();
  } finally {
    await Promise.all([guestContext.close(), hostContext.close()]);
  }
});

test('refuses every File, New entry for the host and the guest of a room', async ({ browser }) => {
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
    await hostAndJoin(host, guest, signaling.roomCode);
    await expect(trackHeader(guest, 'QA Piano')).toBeVisible({ timeout: joinTimeout });

    const song = (page: Page) => page.locator('[data-track-id], [data-part-id]')
      .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-track-id') ?? node.getAttribute('data-part-id')));
    for (const page of [host, guest]) {
      const before = await song(page);
      for (const entry of ['Empty', 'Drums + Bass + Lead', 'Demo song']) {
        await page.getByRole('button', { name: 'File', exact: true }).click();
        await page.getByRole('button', { name: entry, exact: true }).click();
        const warning = page.getByText(/leave the collaboration session before/i);
        await expect(warning).toBeVisible();
        await expect(page.getByRole('dialog', { name: 'Start a new project' })).toHaveCount(0);
        expect(await song(page)).toEqual(before);
        // 다음 항목의 경고를 따로 확인하도록 닫는다.
        await warning.click();
        await expect(warning).toHaveCount(0);
      }
    }
    signaling.assertExpectedMessages();
  } finally {
    await Promise.all([guestContext.close(), hostContext.close()]);
  }
});

test('restores a deleted track with its parts on the other side', async ({ browser }) => {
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
    await hostAndJoin(host, guest, signaling.roomCode);
    await expect(trackHeader(guest, 'QA Piano')).toBeVisible({ timeout: joinTimeout });
    // 참가자 패널이 트랙 목록을 가리지 않게 닫는다.
    await host.getByTitle('Room participants', { exact: true }).click();
    const names = (page: Page) => page.locator('[class*="trackName"]').filter({ hasText: /^QA / }).allTextContents();
    const order = await names(host);

    for (const [actor, peer] of [[host, guest], [guest, host]]) {
      await trackHeader(actor, 'QA Piano').getByTitle('Delete Track', { exact: true }).click();
      await expect(peer.locator('[data-part-id]')).toHaveCount(1);
      await actor.keyboard.press('Control+z');
      for (const page of [actor, peer]) {
        await expect(page.locator('[data-part-id]')).toHaveCount(4);
        await expect.poll(() => names(page)).toEqual(order);
      }
    }
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});
