import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { apiOrigin, appOrigin } from './fixtures/origins';
import { corsHeaders } from './fixtures/sequencer';
import { importQaProject, trackHeader } from './fixtures/sequencer';
import { createSignalingFixture } from './fixtures/signaling';

const joinTimeout = 30_000;
test.describe.configure({ timeout: 150_000 });

const options = { baseURL: appOrigin, viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' } as const;

async function openRoom(browser: Browser, peers: number) {
  const signaling = createSignalingFixture();
  const contexts: BrowserContext[] = [];
  const pages: Page[] = [];
  for (let i = 0; i < peers; i++) {
    const context = await browser.newContext(options);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await signaling.install(context);
    await context.addInitScript(() => {
      const Peer = window.RTCPeerConnection;
      const list: RTCPeerConnection[] = [];
      Object.assign(window, { testPeers: list });
      window.RTCPeerConnection = class extends Peer {
        constructor(configuration?: RTCConfiguration) {
          super(configuration);
          list.push(this);
        }
      };
    });
    contexts.push(context);
    pages.push(await context.newPage());
  }
  return { signaling, contexts, pages, close: () => Promise.all(contexts.map(context => context.close())) };
}

async function startHosting(page: Page): Promise<void> {
  await page.getByTitle('Collaboration', { exact: true }).hover();
  await page.getByTitle('Start hosting a new session', { exact: true }).click();
  await expect(page.getByText('Participants (1/4)')).toBeVisible();
}

const trigger = (page: Page) => page.getByTitle('Room participants', { exact: true });
const names = (page: Page) => page.locator('[data-participant-name]');
const trackMarks = (page: Page, track: string) => trackHeader(page, track).locator('[data-peer-mark="track"]');

async function openPanel(page: Page): Promise<void> {
  if (!await page.getByText(/^Participants \(/).isVisible()) await trigger(page).click();
  await expect(page.getByText(/^Participants \(/)).toBeVisible();
}

async function closePanel(page: Page): Promise<void> {
  if (await page.getByText(/^Participants \(/).isVisible()) await page.keyboard.press('Escape');
  await expect(page.getByText(/^Participants \(/)).toHaveCount(0);
}

async function join(page: Page, code: string): Promise<void> {
  await page.getByTitle('Collaboration', { exact: true }).hover();
  await page.getByTitle('Join an existing session', { exact: true }).click();
  await page.getByPlaceholder('0000').fill(code);
  await page.getByTitle('Join', { exact: true }).click();
}

async function allow(page: Page): Promise<void> {
  await openPanel(page);
  await page.getByTitle('Allow participants to join for 1 minute', { exact: true }).click();
}

test('helps two people into a room and shows who works where', async ({ browser }) => {
  const room = await openRoom(browser, 2);
  const [host, guest] = room.pages;
  try {
    await importQaProject(host);
    await startHosting(host);
    await expect(host.getByText('Send the code to a friend, then press Allow. That lets people join for 1 minute.')).toBeVisible();
    await expect(host.getByText(/^Expires at /)).toBeVisible();

    await host.getByTitle('Copy room code', { exact: true }).click();
    await expect(host.getByTitle('Copy room code', { exact: true })).toHaveText('Copied');
    expect(await host.evaluate(() => navigator.clipboard.readText())).toBe(room.signaling.roomCode);
    await host.getByTitle('Copy invitation link', { exact: true }).click();
    const link = await host.evaluate(() => navigator.clipboard.readText());
    expect(link).toBe(`${appOrigin}/?room=${room.signaling.roomCode}`);

    await guest.goto(link);
    await expect(guest.getByPlaceholder('0000')).toHaveValue(room.signaling.roomCode);
    await expect(guest.getByPlaceholder('0000')).toBeFocused();
    expect(new URL(guest.url()).search).toBe('');
    // 링크만으로는 참가하지 않고, 허용 전에는 다음 할 일을 알려 준다.
    await expect(trigger(guest)).toHaveCount(0);
    await guest.getByTitle('Join', { exact: true }).click();
    await expect(guest.getByText('The host is not letting people in yet. Ask the host to press Allow, then press Join again.')).toBeVisible();

    await allow(host);
    await expect(host.getByText(/People with the code can join for another \d+s\./)).toBeVisible();
    await guest.getByTitle('Join', { exact: true }).click();
    await expect(trackHeader(guest, 'QA Piano')).toBeVisible({ timeout: joinTimeout });
    await openPanel(host);
    await openPanel(guest);
    for (const page of [host, guest]) await expect(names(page)).toHaveText(['Host', 'Guest 1']);

    await guest.getByRole('textbox', { name: 'Your name' }).fill('  <b>Mina</b> with a very long name ');
    await host.getByRole('textbox', { name: 'Your name' }).fill('Jun');
    for (const page of [host, guest]) await expect(names(page)).toHaveText(['Jun', '<b>Mina</b> with a very']);
    await guest.getByRole('textbox', { name: 'Your name' }).fill('Mina');
    for (const page of [host, guest]) await expect(names(page)).toHaveText(['Jun', 'Mina']);

    await guest.keyboard.press('Escape');
    await expect(guest.getByText(/^Participants \(/)).toHaveCount(0);
    await openPanel(guest);
    await guest.locator('[data-lane-track-id]').last().click({ position: { x: 600, y: 10 } });
    await expect(guest.getByText(/^Participants \(/)).toHaveCount(0);
    await closePanel(host);

    await trackHeader(guest, 'QA Piano').getByText('QA Piano').click();
    await expect(trackMarks(host, 'QA Piano')).toHaveText('Mina');
    await trackHeader(host, 'QA Long Part').getByText('QA Long Part').click();
    await expect(trackMarks(guest, 'QA Long Part')).toHaveText('Jun');
    await expect(trackMarks(guest, 'QA Piano')).toHaveCount(0);

    const part = guest.locator('[data-part-id]').first();
    const partId = await part.getAttribute('data-part-id');
    await part.dblclick();
    const mark = host.locator(`[data-part-id="${partId}"] [data-peer-mark="part"]`);
    await expect(mark).toHaveText('Mina');
    // 편집기가 다 열린 뒤에 닫는다.
    await expect(guest.locator('[data-note-pitch]').first()).toBeVisible();
    await guest.keyboard.press('Escape');
    await expect(guest.locator('[data-note-pitch]')).toHaveCount(0);
    await expect(mark).toHaveCount(0);
    // 편집기를 닫아도 고른 트랙의 표시는 남는다.
    await expect(host.locator('[data-peer-mark="track"]')).toHaveCount(1);
    await part.dblclick();
    await expect(mark).toHaveText('Mina');
    await expect(guest.locator('[data-note-pitch]').first()).toBeVisible();
    await guest.keyboard.press('Escape');
    await expect(mark).toHaveCount(0);

    await openPanel(guest);
    await guest.getByTitle('Leave session', { exact: true }).click();
    await expect(host.locator('[data-peer-mark]')).toHaveCount(0);
    await expect(guest.locator('[data-peer-mark]')).toHaveCount(0);

    // 다시 들어온 뒤 강퇴해도 표시가 남지 않는다.
    await join(guest, room.signaling.roomCode);
    // 게스트에는 이전 곡이 남아 있으므로, 곡이 아니라 표시가 돌아오는 것으로 참가를 확인한다.
    await expect(trigger(guest)).toBeVisible({ timeout: joinTimeout });
    await trackHeader(guest, 'QA Piano').getByText('QA Piano').click();
    await expect(trackMarks(host, 'QA Piano')).toHaveText('Mina', { timeout: joinTimeout });
    await openPanel(host);
    await host.getByText('Mina', { exact: true }).first().hover();
    await host.getByTitle('Kick Mina', { exact: true }).click();
    await expect(host.locator('[data-peer-mark]')).toHaveCount(0);
    room.signaling.assertExpectedMessages();
  } finally {
    await room.close();
  }
});

test('shows the same people to two guests and removes all marks when the room ends', async ({ browser }) => {
  const room = await openRoom(browser, 3);
  const [host, first, second] = room.pages;
  try {
    await importQaProject(host);
    await startHosting(host);
    await allow(host);
    for (const guest of [first, second]) {
      await guest.goto('/');
      await join(guest, room.signaling.roomCode);
      await expect(trackHeader(guest, 'QA Piano')).toBeVisible({ timeout: joinTimeout });
    }
    for (const page of room.pages) {
      await openPanel(page);
      await expect(names(page)).toHaveText(['Host', 'Guest 1', 'Guest 2']);
    }
    await second.getByRole('textbox', { name: 'Your name' }).fill('Sol');
    for (const page of room.pages) await expect(names(page)).toHaveText(['Host', 'Guest 1', 'Sol']);
    for (const page of room.pages) await closePanel(page);

    for (const page of room.pages) await trackHeader(page, 'QA Piano').getByText('QA Piano').click();
    await expect(trackMarks(host, 'QA Piano')).toHaveText(['G1', 'So']);
    await expect(trackMarks(first, 'QA Piano')).toHaveText(['H', 'So']);
    await expect(trackMarks(second, 'QA Piano')).toHaveText(['H', 'G1']);

    await second.locator('[data-part-id="qa-short-1"]').dblclick();
    await expect(host.locator('[data-peer-mark="part"]')).toHaveText('Sol');
    await expect(first.locator('[data-peer-mark="part"]')).toHaveText('Sol');

    await openPanel(host);
    await host.getByTitle('Stop hosting', { exact: true }).click();
    for (const page of room.pages) await expect(page.locator('[data-peer-mark]')).toHaveCount(0);
    room.signaling.assertExpectedMessages();
  } finally {
    await room.close();
  }
});

test('keeps one mark per person through a peer retry', async ({ browser }) => {
  const room = await openRoom(browser, 2);
  const [host, guest] = room.pages;
  try {
    await importQaProject(host);
    await startHosting(host);
    await allow(host);
    await guest.goto('/');
    await join(guest, room.signaling.roomCode);
    await expect(trackHeader(guest, 'QA Piano')).toBeVisible({ timeout: joinTimeout });
    await closePanel(host);
    await trackHeader(guest, 'QA Piano').getByText('QA Piano').click();
    await trackHeader(host, 'QA Long Part').getByText('QA Long Part').click();
    await expect(trackMarks(host, 'QA Piano')).toHaveText('Guest 1');
    await expect(trackMarks(guest, 'QA Long Part')).toHaveText('Host');

    type TestWindow = Window & { testPeers: RTCPeerConnection[] };
    const count = () => guest.evaluate(() => (window as unknown as TestWindow).testPeers.length);
    const state = () => guest.evaluate(() => (window as unknown as TestWindow).testPeers.at(-1)?.connectionState);
    await expect.poll(state).toBe('connected');
    const before = await count();
    await guest.evaluate(() => {
      const peer = (window as unknown as TestWindow).testPeers.at(-1)!;
      Object.defineProperty(peer, 'connectionState', { configurable: true, get: () => 'failed' });
      peer.dispatchEvent(new Event('connectionstatechange'));
    });
    // 호스트와 끊긴 동안에는 오래된 위치를 보여주지 않는다.
    await expect(guest.locator('[data-peer-mark]')).toHaveCount(0);
    await expect.poll(count).toBe(before + 1);
    await expect.poll(state, { timeout: joinTimeout }).toBe('connected');

    await expect(trackMarks(guest, 'QA Long Part')).toHaveText('Host', { timeout: joinTimeout });
    await expect(trackMarks(host, 'QA Piano')).toHaveText('Guest 1');
    for (const page of room.pages) await expect(page.locator('[data-peer-mark]')).toHaveCount(1);
    await openPanel(host);
    await expect(names(host)).toHaveText(['Host', 'Guest 1']);
    room.signaling.assertExpectedMessages();
  } finally {
    await room.close();
  }
});

test('explains why a join was refused', async ({ browser }) => {
  const room = await openRoom(browser, 1);
  const [guest] = room.pages;
  const info = {
    success: true, roomCode: room.signaling.roomCode, hostId: 'someone', status: 'active', allowJoin: false,
    participantCount: 1, maxParticipants: 4, createdAt: 0, expiresAt: Date.now() + 60_000,
  };
  try {
    let reply: { status: number; json: object } = { status: 200, json: info };
    await room.contexts[0].route(`${apiOrigin}/online-sequencer/rooms/*`, route =>
      route.fulfill({ ...reply, headers: corsHeaders }));
    await guest.goto('/');
    await guest.getByTitle('Collaboration', { exact: true }).hover();
    await guest.getByTitle('Join an existing session', { exact: true }).click();
    await guest.getByPlaceholder('0000').fill(room.signaling.roomCode);
    for (const [next, message] of [
      [{ status: 200, json: { ...info, participantCount: 4 } }, /This room is full/],
      [{ status: 200, json: { ...info, status: 'expired' } }, /This room has expired/],
      [{ status: 404, json: { success: false, error: 'ROOM_NOT_FOUND' } }, /Check the four digits/],
      [{ status: 403, json: { success: false, error: 'KICKED' } }, /The host removed you/],
    ] as const) {
      reply = next;
      await guest.getByTitle('Join', { exact: true }).click();
      await expect(guest.getByText(message)).toBeVisible();
      await expect(guest.getByPlaceholder('0000')).toHaveValue(room.signaling.roomCode);
    }
  } finally {
    await room.close();
  }
});

test('shows the text to copy when the clipboard refuses', async ({ browser }) => {
  const room = await openRoom(browser, 1);
  const [host] = room.pages;
  try {
    await host.addInitScript(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error('Denied'));
    });
    await host.goto('/');
    await startHosting(host);
    await host.getByTitle('Copy room code', { exact: true }).click();
    await expect(host.getByText(/^Could not copy\./)).toBeVisible();
    await expect(host.getByRole('textbox', { name: 'Text to copy' })).toHaveValue(room.signaling.roomCode);
    await expect(host.getByTitle('Copy room code', { exact: true })).toHaveText('Copy code');
  } finally {
    await room.close();
  }
});
