import { execFileSync } from 'node:child_process';
import { chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { appOrigin } from './fixtures/origins';
import { importQaProject, routeLocalRequests, test, trackHeader } from './fixtures/sequencer';
import { createSignalingFixture } from './fixtures/signaling';

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Recover unsaved work' });

interface StoredCopy { copyId: string; sequence: number; names: string[] }

/** 저장된 사본을 앱 코드를 거치지 않고 직접 읽습니다. */
function storedCopies(page: Page): Promise<StoredCopy[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('online-sequencer-recovery', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('records');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const store = db.transaction('records', 'readonly').objectStore('records');
    const result = <T>(request: IDBRequest<T>) => new Promise<T>(resolve => { request.onsuccess = () => resolve(request.result); });
    const [keys, values] = await Promise.all([result(store.getAllKeys()), result(store.getAll())]);
    db.close();
    return (keys as Array<[string, number, number]>).flatMap(([copyId, sequence, index], i) => index === 0
      ? [{ copyId, sequence, names: values[i].project.tracks.map((track: { name: string }) => track.name) as string[] }]
      : []);
  });
}

const latestNames = async (page: Page) =>
  (await storedCopies(page)).sort((a, b) => b.sequence - a.sequence)[0]?.names ?? [];

/** 첫 트랙의 이름을 바꿔 편집 하나를 만듭니다. */
async function renameTrack(page: Page, from: string, to: string): Promise<void> {
  await trackHeader(page, from).getByText(from, { exact: true }).dblclick();
  const input = page.locator('[data-track-id] input[type="text"]');
  await input.fill(to);
  await input.press('Enter');
  await expect(trackHeader(page, to)).toBeVisible();
}

async function editAndWaitForCopy(page: Page, from: string, to: string): Promise<void> {
  await renameTrack(page, from, to);
  await expect.poll(() => latestNames(page), { timeout: 15_000 }).toContain(to);
}

async function expectNoOffer(page: Page): Promise<void> {
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  // 확인은 시작할 때 비동기로 끝나므로, 사본이 있었다면 나타났을 만큼 기다립니다.
  await page.waitForTimeout(1500);
  await expect(dialog(page)).toHaveCount(0);
}

test('offers nothing for a fresh profile, the demo song, an opened file, playback and the locator', async ({ page }) => {
  await page.goto('/');
  await expectNoOffer(page);
  await page.reload();
  await expectNoOffer(page);
  await importQaProject(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  await page.locator('[data-part-id="qa-short-1"]').dblclick();
  await expect(page.locator('[data-note-pitch]')).toHaveCount(2);
  await page.mouse.wheel(300, 0);
  await page.waitForTimeout(7000);
  expect(await storedCopies(page)).toEqual([]);
  await page.reload();
  await expectNoOffer(page);
});

test('recovers the edited project after a reload, with keyboard handling, and keeps it until it is stored again', async ({ page }) => {
  await importQaProject(page);
  await editAndWaitForCopy(page, 'QA Piano', 'Recovered Piano');
  const [before] = await storedCopies(page);
  await page.reload();

  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toContainText('qa-project');
  await expect(dialog(page)).toContainText(/\d+ tracks?, \d+ notes?/);
  const recover = dialog(page).getByRole('button', { name: 'Recover' });
  const discard = dialog(page).getByRole('button', { name: 'Discard' });
  const close = dialog(page).getByRole('button', { name: 'Decide later' });
  await expect(recover).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(recover).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(discard).toBeFocused();
  await page.keyboard.press('Tab');
  // Space는 뒤의 재생을 시작하지 않고 초점이 있는 버튼을 누릅니다.
  await page.keyboard.press('Space');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(trackHeader(page, 'Recovered Piano')).toBeVisible();

  await expect.poll(async () => (await storedCopies(page)).map(copy => copy.copyId === before.copyId)).toEqual([false]);
  // 저장하지 않았으므로 다시 시작해도 제안합니다.
  await page.reload();
  await expect(dialog(page)).toContainText('qa-project');
});

test('shows the dialog in both themes', async ({ page }, testInfo) => {
  await importQaProject(page);
  await editAndWaitForCopy(page, 'QA Piano', 'Theme check');
  const colors: string[] = [];
  for (const theme of ['dark', 'light']) {
    await page.evaluate(value => localStorage.setItem('theme', value), theme);
    await page.reload();
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    colors.push(await dialog(page).locator('> div').evaluate(node => getComputedStyle(node).backgroundColor));
    await page.screenshot({ path: testInfo.outputPath(`recovery-${theme}.png`) });
  }
  expect(colors[0]).not.toBe(colors[1]);
});

test('keeps the copy when the user decides later and drops it after Discard', async ({ page }) => {
  await importQaProject(page);
  await editAndWaitForCopy(page, 'QA Piano', 'Undecided');
  await page.reload();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await page.reload();
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Discard' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => storedCopies(page)).toEqual([]);
  await page.reload();
  await expectNoOffer(page);
});

test('removes the copy after a save, keeps it after a MIDI export, and starts a new one on the next edit', async ({ page }) => {
  await importQaProject(page);
  await editAndWaitForCopy(page, 'QA Piano', 'Saved Piano');
  const fileButton = page.getByTitle('File operations');
  const save = async (entry: string) => {
    await fileButton.hover();
    await page.getByRole('button', { name: entry, exact: true }).click();
    await page.getByLabel(/(Project|MIDI File) Name:/).press('Enter');
  };
  await save('Save as MIDI');
  await page.waitForTimeout(500);
  expect(await storedCopies(page)).toHaveLength(1);
  const download = page.waitForEvent('download');
  await save('Save');
  await download;
  await expect.poll(() => storedCopies(page)).toEqual([]);
  await page.reload();
  await expectNoOffer(page);
  await importQaProject(page);
  await editAndWaitForCopy(page, 'QA Piano', 'Edited again');
});

test('leaves the copy of an open tab alone and offers it once that tab is closed', async ({ context, page }) => {
  await importQaProject(page);
  await editAndWaitForCopy(page, 'QA Piano', 'First tab');
  const second = await context.newPage();
  await importQaProject(second);
  await second.waitForTimeout(1500);
  await expect(dialog(second)).toHaveCount(0);
  await renameTrack(second, 'QA Piano', 'Second tab');
  await expect.poll(async () => (await storedCopies(second)).map(copy => copy.names[0]).sort(), { timeout: 15_000 })
    .toEqual(['First tab', 'Second tab']);
  await page.close();
  const third = await context.newPage();
  await third.goto('/');
  await expect(dialog(third)).toBeVisible();
  await dialog(third).getByRole('button', { name: 'Recover' }).click();
  await expect(trackHeader(third, 'First tab')).toBeVisible();
  await expect(trackHeader(second, 'Second tab')).toBeVisible();
});

test('falls back to the previous copy when the newest one is corrupt, then reports an unreadable one once', async ({ page }) => {
  await importQaProject(page);
  await editAndWaitForCopy(page, 'QA Piano', 'Good copy');
  await editAndWaitForCopy(page, 'Good copy', 'Broken copy');
  // 새 페이지가 손상시키기 전에 읽지 않도록 앱이 없는 같은 origin의 문서에서 망가뜨립니다.
  await page.goto('/vite.svg');
  const corrupt = (all: boolean) => page.evaluate(async (everySequence) => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('online-sequencer-recovery', 1);
      request.onsuccess = () => resolve(request.result);
    });
    const transaction = db.transaction('records', 'readwrite');
    const store = transaction.objectStore('records');
    const request = store.getAllKeys();
    request.onsuccess = () => {
      const keys = request.result as Array<[string, number, number]>;
      const newest = Math.max(...keys.map(key => key[1]));
      for (const key of keys) if (everySequence || key[1] === newest) store.put({ broken: true }, key);
    };
    await new Promise<void>(resolve => { transaction.oncomplete = () => resolve(); });
    db.close();
  }, all);
  await corrupt(false);
  await page.goto('/');
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Recover' }).click();
  await expect(trackHeader(page, 'Good copy')).toBeVisible();

  await editAndWaitForCopy(page, 'Good copy', 'Unreadable');
  await page.goto('/vite.svg');
  await corrupt(true);
  await page.goto('/');
  await expect(page.getByText('A recovery copy could not be read and was removed.')).toHaveCount(1);
  await expectNoOffer(page);
  await page.reload();
  await expectNoOffer(page);
  await expect(page.getByText('A recovery copy could not be read and was removed.')).toHaveCount(0);
});

test('keeps editing when storage is full and reports once per failure streak', async ({ context, page }) => {
  // Chromium은 남은 용량을 30초쯤 캐시하므로 용량을 바꾼 뒤에는 편집을 반복하며 기다립니다.
  test.setTimeout(150_000);
  const session = await context.newCDPSession(page);
  const origin = new URL(appOrigin).origin;
  // 데이터베이스를 처음 열기 전에 줄이면 첫 저장부터 실제 QuotaExceededError가 납니다.
  await session.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1 });
  // 앱은 알림을 낼 때마다 원인을 경고로 남깁니다.
  let notices = 0;
  page.on('console', (message) => {
    if (message.text().startsWith('[Recovery] Could not store')) {
      notices++;
    }
  });
  await importQaProject(page);
  let name = 'QA Piano';
  let edits = 0;
  const edit = async () => {
    const next = `Edit ${++edits}`;
    await renameTrack(page, name, next);
    name = next;
    // 저장 시도가 끝날 시간을 둡니다.
    await page.waitForTimeout(3000);
  };
  const notice = page.getByText('Unsaved work could not be backed up', { exact: false });

  await edit();
  await expect(notice).toBeVisible();
  await edit();
  await edit();
  expect(notices).toBe(1);
  expect(await storedCopies(page)).toEqual([]);

  await session.send('Storage.overrideQuotaForOrigin', { origin });
  await expect(async () => {
    await edit();
    expect(await latestNames(page)).toContain(name);
  }).toPass({ timeout: 60_000 });
  expect(notices).toBe(1);

  await session.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1 });
  await expect(async () => {
    await edit();
    expect(notices).toBe(2);
  }).toPass({ timeout: 60_000 });
  const lastGood = await latestNames(page);
  await edit();
  await edit();
  expect(notices).toBe(2);
  expect(lastGood.length).toBeGreaterThan(0);
  expect(await latestNames(page)).toEqual(lastGood);
});

test('keeps editing without IndexedDB', async ({ context, page }) => {
  await context.addInitScript(() => Object.defineProperty(window, 'indexedDB', { value: undefined }));
  await importQaProject(page);
  await renameTrack(page, 'QA Piano', 'No storage');
  await expect(page.getByText('Unsaved work could not be backed up', { exact: false })).toBeVisible({ timeout: 15_000 });
  await renameTrack(page, 'No storage', 'Still editing');
});

test('uses a channel to leave open tabs alone when Web Locks are missing', async ({ context, page }) => {
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined }));
  await importQaProject(page);
  await editAndWaitForCopy(page, 'QA Piano', 'No locks');
  const second = await context.newPage();
  await importQaProject(second);
  await second.waitForTimeout(2500);
  await expect(dialog(second)).toHaveCount(0);
  await page.close();
  await second.reload();
  await expect(dialog(second)).toBeVisible();
});

/** 이 프로필로 띄운 브라우저 프로세스를 닫지 않고 강제로 끝냅니다. */
async function killBrowser(context: BrowserContext, profile: string): Promise<void> {
  const session = await context.browser()!.newBrowserCDPSession();
  const { processInfo } = await session.send('SystemInfo.getProcessInfo');
  const browser = processInfo.find(info => info.type === 'browser');
  if (!browser) throw new Error(`No browser process for ${profile}`);
  const closed = new Promise<void>(resolve => context.once('close', () => resolve()));
  if (process.platform === 'win32') execFileSync('taskkill', ['/F', '/T', '/PID', String(browser.id)]);
  else process.kill(browser.id, 'SIGKILL');
  await closed;
}

test('recovers after the browser process is killed', async () => {
  const profile = test.info().outputPath('profile');
  const launch = async () => {
    const context = await chromium.launchPersistentContext(profile, {
      baseURL: appOrigin, viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block',
    });
    await routeLocalRequests(context);
    return context;
  };
  const first = await launch();
  const page = first.pages()[0] ?? await first.newPage();
  await importQaProject(page);
  await editAndWaitForCopy(page, 'QA Piano', 'Survived the kill');
  await killBrowser(first, profile);

  const second = await launch();
  try {
    const next = second.pages()[0] ?? await second.newPage();
    await next.goto('/');
    await expect(dialog(next)).toBeVisible();
    await dialog(next).getByRole('button', { name: 'Recover' }).click();
    await expect(trackHeader(next, 'Survived the kill')).toBeVisible();
  } finally {
    await second.close();
  }
});

test('stores an edit that is followed by a reload before the debounce elapses', async ({ page }) => {
  await importQaProject(page);
  await renameTrack(page, 'QA Piano', 'Just typed');
  await page.reload();
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Recover' }).click();
  await expect(trackHeader(page, 'Just typed')).toBeVisible();
});

test('stores as soon as the page is hidden', async ({ page }) => {
  await page.clock.install();
  await importQaProject(page);
  await renameTrack(page, 'QA Piano', 'Hidden tab');
  // 가짜 시계를 멈춰 debounce 타이머가 끝나지 않게 합니다.
  await page.clock.pauseAt(Date.now() + 100);
  await renameTrack(page, 'Hidden tab', 'Hidden tab again');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => latestNames(page)).toContain('Hidden tab again');
});

test('keeps the demo song from overwriting a project recovered before it arrives', async ({ page }) => {
  await importQaProject(page);
  await editAndWaitForCopy(page, 'QA Piano', 'Before the demo');
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/samples/midi-files/**', async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  await dialog(page).getByRole('button', { name: 'Recover' }).click();
  await expect(trackHeader(page, 'Before the demo')).toBeVisible();
  const demo = page.waitForResponse('**/samples/midi-files/**');
  release();
  await demo;
  await page.waitForTimeout(1000);
  await expect(trackHeader(page, 'Before the demo')).toBeVisible();
  await expect(trackHeader(page, 'Jace - Glassy Snow')).toHaveCount(0);
});

test('does not put the demo song over a recovered project without clips after the editor is mounted again', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({
    name: 'empty.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      version: 2,
      timing: { ppqn: 480, tempoMap: [{ tick: 0, mpqn: 500000 }], timeSigMap: [{ tick: 0, num: 4, den: 4 }] },
      tracks: [{ id: 't', name: 'No clips', instrument: 'piano', volume: 0.8, pan: 0, effects: [], solo: false, mute: false, mutedBySolo: false }],
      midiParts: [],
    })),
  });
  await editAndWaitForCopy(page, 'No clips', 'Still no clips');
  await page.reload();
  await dialog(page).getByRole('button', { name: 'Recover' }).click();
  await expect(trackHeader(page, 'Still no clips')).toBeVisible();
  // 좁은 화면은 편집기를 내리고, 다시 넓히면 새로 올립니다.
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(trackHeader(page, 'Still no clips')).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(trackHeader(page, 'Still no clips')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(trackHeader(page, 'Still no clips')).toBeVisible();
  await expect(trackHeader(page, 'Jace - Glassy Snow')).toHaveCount(0);
});

test('does not store the host project for a guest and keeps the own copy of the guest', async ({ browser }) => {
  test.setTimeout(150_000);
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
    await importQaProject(guest);
    await editAndWaitForCopy(guest, 'QA Piano', 'Guest own work');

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

    await renameTrack(host, 'QA Piano', 'Host change');
    await expect(trackHeader(guest, 'Host change')).toBeVisible();
    await expect.poll(() => latestNames(host), { timeout: 15_000 }).toContain('Host change');
    await renameTrack(guest, 'Host change', 'Guest change');
    await expect(trackHeader(host, 'Guest change')).toBeVisible();
    await expect.poll(() => latestNames(host), { timeout: 15_000 }).toContain('Guest change');
    await guest.waitForTimeout(6000);
    const whileGuest = await storedCopies(guest);
    expect(whileGuest.map(copy => copy.names[0])).toEqual(['Guest own work']);

    await guest.getByTitle('Room participants', { exact: true }).click();
    await guest.getByTitle('Leave session', { exact: true }).click();
    await guest.waitForTimeout(6000);
    expect(await storedCopies(guest)).toEqual(whileGuest);
    await renameTrack(guest, 'Guest change', 'After leaving');
    await expect.poll(async () => (await storedCopies(guest)).map(copy => copy.names[0]).sort(), { timeout: 15_000 })
      .toEqual(['After leaving', 'Guest own work']);
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});
