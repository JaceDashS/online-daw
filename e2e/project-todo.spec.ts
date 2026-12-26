import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { appOrigin } from './fixtures/origins';
import { importQaProject, qaProject, test, trackHeader } from './fixtures/sequencer';
import { createSignalingFixture } from './fixtures/signaling';

const joinTimeout = 30_000;
const tab = (page: Page, name: 'Effects' | 'Todo') => page.getByRole('tab', { name, exact: true });
const newTodo = (page: Page) => page.getByRole('textbox', { name: 'New todo' });
const rows = (page: Page) => page.getByRole('list', { name: 'Todos' }).getByRole('listitem');
const done = (page: Page, title: string) => page.getByRole('checkbox', { name: `Done: ${title}`, exact: true });
const action = (page: Page, name: 'Edit' | 'Move up' | 'Move down' | 'Delete', title: string) =>
  page.getByRole('button', { name: `${name}: ${title}`, exact: true });
const filter = (page: Page, name: 'All' | 'Open' | 'Done') =>
  page.getByRole('group', { name: 'Filter' }).getByRole('button', { name: new RegExp(`^${name} \\(`) });
const titles = (page: Page) => rows(page).locator('span:first-of-type').allTextContents();

async function openTodos(page: Page): Promise<void> {
  await tab(page, 'Todo').click();
  await expect(newTodo(page)).toBeVisible();
}

async function add(page: Page, ...items: string[]): Promise<void> {
  for (const item of items) {
    await newTodo(page).fill(item);
    await newTodo(page).press('Enter');
  }
}

test('adds, edits, completes, filters, moves and deletes without losing the focus', async ({ page }) => {
  await importQaProject(page);
  await expect(tab(page, 'Effects')).toHaveAttribute('aria-selected', 'true');
  await openTodos(page);
  await expect(page.getByText('No todos yet.')).toBeVisible();

  await add(page, 'one', '  two  ', 'three', '<b>four</b>');
  await expect(newTodo(page)).toBeFocused();
  await expect(newTodo(page)).toHaveValue('');
  expect(await titles(page)).toEqual(['one', 'two', 'three', '<b>four</b>']);
  // A refused Add must not pull the focus back to the input later.
  await page.getByRole('button', { name: 'Add', exact: true }).dispatchEvent('click');
  await filter(page, 'Open').click();
  await expect(filter(page, 'Open')).toBeFocused();
  await filter(page, 'All').click();
  await newTodo(page).fill('by button');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(rows(page)).toHaveCount(5);
  await expect(newTodo(page)).toBeFocused();
  await action(page, 'Delete', 'by button').click();

  await action(page, 'Edit', 'one').click();
  const editor = page.getByRole('textbox', { name: 'Todo title' });
  await expect(editor).toBeFocused();
  await editor.fill('first');
  await editor.press('Enter');
  await expect(action(page, 'Edit', 'first')).toBeFocused();
  await action(page, 'Edit', 'first').click();
  await editor.fill('discarded');
  await editor.press('Escape');
  await expect(action(page, 'Edit', 'first')).toBeFocused();
  await action(page, 'Edit', 'first').click();
  await editor.fill('   ');
  await editor.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('A title cannot be empty.');
  await newTodo(page).click();
  await expect(editor).toHaveCount(0);
  await action(page, 'Edit', 'two').click();
  await editor.fill('second');
  await newTodo(page).click();
  expect(await titles(page)).toEqual(['first', 'second', 'three', '<b>four</b>']);

  // Under the Open filter a completed item disappears and the next one takes the focus.
  await filter(page, 'Open').click();
  await done(page, 'second').click();
  await expect(done(page, 'second')).toHaveCount(0);
  await expect(done(page, 'three')).toBeFocused();
  await expect(filter(page, 'Done')).toHaveText('Done (1)');
  await expect(filter(page, 'Open')).toHaveText('Open (3)');

  // A move passes the neighbouring visible item; the hidden one keeps its place among the others.
  await action(page, 'Move up', 'three').click();
  await expect(action(page, 'Move up', 'three')).toBeFocused();
  await expect(action(page, 'Move up', 'three')).toHaveAttribute('aria-disabled', 'true');
  await filter(page, 'All').click();
  expect(await titles(page)).toEqual(['three', 'first', 'second', '<b>four</b>']);
  await action(page, 'Move down', 'three').click();
  await expect(action(page, 'Move down', 'three')).toBeFocused();
  expect(await titles(page)).toEqual(['first', 'three', 'second', '<b>four</b>']);

  await action(page, 'Delete', 'three').click();
  await expect(done(page, 'second')).toBeFocused();
  await action(page, 'Delete', '<b>four</b>').click();
  await expect(done(page, 'second')).toBeFocused();
  await filter(page, 'Done').click();
  await done(page, 'second').click();
  await expect(page.getByText('No done todos.')).toBeVisible();
  await expect(newTodo(page)).toBeFocused();
  await add(page, 'visible again');
  await expect(filter(page, 'All')).toHaveAttribute('aria-pressed', 'true');

  for (const title of ['first', 'second', 'visible again']) await action(page, 'Delete', title).click();
  await expect(newTodo(page)).toBeFocused();
  await expect(page.getByText('No todos yet.')).toBeVisible();
});

test('works with the keyboard only and keeps its keys away from the app shortcuts', async ({ page }) => {
  await importQaProject(page);
  await page.locator('[data-part-id="qa-short-1"]').click();
  const parts = await page.locator('[data-part-id]').count();
  await tab(page, 'Effects').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab(page, 'Todo')).toBeFocused();
  await expect(tab(page, 'Todo')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Space');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Home');
  await expect(tab(page, 'Effects')).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Tab');
  await expect(newTodo(page)).toBeFocused();

  await page.keyboard.type('q n f m 1 3 4');
  await page.keyboard.press('Enter');
  await page.keyboard.type('keyboard item');
  await page.keyboard.press('Enter');
  await page.keyboard.type('abc');
  await page.keyboard.press('Control+z');
  await expect(newTodo(page)).not.toHaveValue('abc');
  await newTodo(page).fill('');
  await expect(rows(page)).toHaveCount(2);

  await done(page, 'keyboard item').focus();
  await page.keyboard.press('Space');
  await expect(done(page, 'keyboard item')).toBeChecked();
  for (const key of ['Delete', 'Backspace', 'Control+z', 'm']) await page.keyboard.press(key);
  await action(page, 'Move up', 'keyboard item').focus();
  await page.keyboard.press('Enter');
  expect(await titles(page)).toEqual(['keyboard item', 'q n f m 1 3 4']);
  await action(page, 'Move down', 'keyboard item').focus();
  await page.keyboard.press('Space');
  expect(await titles(page)).toEqual(['q n f m 1 3 4', 'keyboard item']);
  await action(page, 'Delete', 'keyboard item').focus();
  await page.keyboard.press('Delete');
  await expect(rows(page)).toHaveCount(2);
  await page.keyboard.press('Enter');
  await expect(rows(page)).toHaveCount(1);
  await expect(done(page, 'q n f m 1 3 4')).toBeFocused();

  // 패널의 어떤 키도 재생, 클립 삭제를 건드리지 않았다.
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(page.locator('[data-part-id]')).toHaveCount(parts);
});

test('does not add or save while a composition is being confirmed', async ({ page }) => {
  await importQaProject(page);
  await openTodos(page);
  const confirmComposition = (name: string) => page.getByRole('textbox', { name }).evaluate((element) => {
    for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
      element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));
    }
  });
  await newTodo(page).fill('한글');
  await confirmComposition('New todo');
  await expect(rows(page)).toHaveCount(0);
  await expect(newTodo(page)).toHaveValue('한글');
  await newTodo(page).press('Enter');
  await expect(rows(page)).toHaveCount(1);
  await action(page, 'Edit', '한글').click();
  await page.getByRole('textbox', { name: 'Todo title' }).fill('日本語');
  await confirmComposition('Todo title');
  await expect(page.getByRole('textbox', { name: 'Todo title' })).toBeFocused();
});

test('shows the length and item limits and repairs a broken list with one warning', async ({ page }) => {
  await importQaProject(page);
  const base = JSON.parse(await readFile(qaProject, 'utf8'));
  const todo = (index: number) => ({ id: `id-${index}`, title: `item ${index}`, completed: false,
    createdAt: '2026-01-02T03:04:05.000Z', updatedAt: '2026-01-02T03:04:05.000Z' });
  const load = (todos: unknown[]) => page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({
    name: 'todos.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...base, todos })),
  });
  await openTodos(page);
  await load([todo(1), null, { title: 'no flag' }]);
  await expect(page.getByText('2 unreadable Todo items were left out of this project.')).toBeVisible();
  await expect(rows(page)).toHaveCount(1);

  await newTodo(page).fill('a'.repeat(201));
  await expect(page.getByText('Titles can be up to 200 characters (now 201).')).toBeVisible();
  await newTodo(page).press('Enter');
  await expect(rows(page)).toHaveCount(1);
  await action(page, 'Edit', 'item 1').click();
  await page.getByRole('textbox', { name: 'Todo title' }).fill('b'.repeat(201));
  await newTodo(page).click();
  await expect(page.getByRole('alert')).toHaveText('Titles can be up to 200 characters (now 201).');
  await expect(page.getByRole('textbox', { name: 'Todo title' })).toHaveValue('b'.repeat(201));
  await page.getByRole('textbox', { name: 'Todo title' }).press('Escape');

  await load(Array.from({ length: 500 }, (_, index) => todo(index)));
  await expect(rows(page)).toHaveCount(500);
  await expect(page.getByText('The list is full (500 items). Delete one to add another.')).toBeVisible();
  await newTodo(page).fill('over');
  await newTodo(page).press('Enter');
  await expect(rows(page)).toHaveCount(500);
  await done(page, 'item 499').check();
  await action(page, 'Delete', 'item 499').click();
  await expect(done(page, 'item 498')).toBeFocused();
  await newTodo(page).press('Enter');
  await expect(done(page, 'over')).toBeInViewport();
});

test('saves the list in the project file, reopens it and keeps tab and list across hiding', async ({ page }) => {
  await importQaProject(page);
  await openTodos(page);
  await add(page, 'saved open', 'saved done');
  await done(page, 'saved done').check();
  // Selection does not change the list, and the list does not need a track.
  await trackHeader(page, 'QA Piano').click();
  await expect(rows(page)).toHaveCount(2);
  await page.getByTitle('Hide Inspector', { exact: true }).click();
  await page.getByTitle('Show Inspector', { exact: true }).click();
  await expect(tab(page, 'Todo')).toHaveAttribute('aria-selected', 'true');
  await expect(rows(page)).toHaveCount(2);

  await done(page, 'saved done').focus();
  await page.locator('body').click({ position: { x: 600, y: 990 } });
  await page.keyboard.press('Control+s');
  const json = page.waitForEvent('download', download => download.suggestedFilename().endsWith('.json'));
  await page.getByRole('button', { name: 'Save', exact: true }).last().click();
  const saved = await (await json).path();
  const stored = JSON.parse(await readFile(saved, 'utf8'));
  expect(stored.version).toBe(2);
  expect(stored.todos.map((todo: { title: string; completed: boolean }) => [todo.title, todo.completed]))
    .toEqual([['saved open', false], ['saved done', true]]);

  const picker = page.locator('input[type=file][accept=".json,.zip"]');
  await picker.setInputFiles(qaProject);
  await expect(rows(page)).toHaveCount(0);
  await picker.setInputFiles({ name: 'saved.json', mimeType: 'application/json', buffer: await readFile(saved) });
  await expect(rows(page)).toHaveCount(2);
  await expect(done(page, 'saved done')).toBeChecked();
});

test('recovers a Todo edit after a reload, and a Todo edit does not stop playback', async ({ page }) => {
  await importQaProject(page);
  await openTodos(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await add(page, 'recover me');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  // 마지막 편집 뒤의 저장을 기다립니다.
  await expect.poll(() => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('online-sequencer-recovery', 1);
      request.onsuccess = () => resolve(request.result);
    });
    const values = await new Promise<Array<{ project?: unknown }>>((resolve) => {
      const request = db.transaction('records', 'readonly').objectStore('records').getAll();
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    return JSON.stringify(values.map(value => value.project ?? null));
  }), { timeout: 15_000 }).toContain('recover me');
  await page.reload();
  await page.getByRole('dialog', { name: 'Recover unsaved work' }).getByRole('button', { name: 'Recover' }).click();
  await openTodos(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(done(page, 'recover me')).toBeVisible();
});

test('keeps each side of a room to its own list, also after a peer retry', async ({ browser }) => {
  test.setTimeout(120_000);
  const options = { baseURL: appOrigin, viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' } as const;
  const hostContext = await browser.newContext(options);
  const guestContext = await browser.newContext(options);
  const signaling = createSignalingFixture();
  try {
    await signaling.install(hostContext);
    await signaling.install(guestContext);
    await guestContext.addInitScript(() => {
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
    type TestWindow = Window & { testPeers: RTCPeerConnection[] };
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    await importQaProject(host);
    await openTodos(host);
    await add(host, 'host only');
    await importQaProject(guest);
    await openTodos(guest);
    await add(guest, 'guest old song');
    const note = 'Todos are not shared with the room.';
    await expect(host.getByText(note)).toHaveCount(0);

    await host.getByTitle('Collaboration', { exact: true }).hover();
    await host.getByTitle('Start hosting a new session', { exact: true }).click();
    await expect(host.getByText(note)).toBeVisible();
    await host.getByTitle('Allow participants to join for 1 minute', { exact: true }).click();
    await host.getByTitle('Room participants', { exact: true }).click();
    await guest.getByTitle('Collaboration', { exact: true }).hover();
    await guest.getByTitle('Join an existing session', { exact: true }).click();
    await guest.getByPlaceholder('0000').fill(signaling.roomCode);
    await guest.getByTitle('Join', { exact: true }).click();
    await expect(rows(guest)).toHaveCount(0, { timeout: joinTimeout });
    await expect(guest.getByText(note)).toBeVisible();

    await add(guest, 'guest in room');
    await add(host, 'host in room');
    // 방 안의 편집이 오가는 것을 확인해, 그때까지 Todo가 새지 않았음을 봅니다.
    await host.getByTitle('Add Track', { exact: true }).click();
    await host.getByRole('button', { name: 'Instrument', exact: true }).click();
    await expect(trackHeader(guest, 'Track Control 4')).toBeVisible({ timeout: joinTimeout });
    expect(await titles(guest)).toEqual(['guest in room']);
    expect(await titles(host)).toEqual(['host only', 'host in room']);
    await expect(guest.getByText(/could not be shared/)).toHaveCount(0);

    const peers = () => guest.evaluate(() => (window as unknown as TestWindow).testPeers.length);
    const state = () => guest.evaluate(() => (window as unknown as TestWindow).testPeers.at(-1)?.connectionState);
    await expect.poll(state).toBe('connected');
    const before = await peers();
    await guest.evaluate(() => {
      const peer = (window as unknown as TestWindow).testPeers.at(-1)!;
      Object.defineProperty(peer, 'connectionState', { configurable: true, get: () => 'failed' });
      peer.dispatchEvent(new Event('connectionstatechange'));
    });
    await expect.poll(peers).toBe(before + 1);
    await expect.poll(state, { timeout: joinTimeout }).toBe('connected');
    await host.getByTitle('Add Track', { exact: true }).click();
    await host.getByRole('button', { name: 'Instrument', exact: true }).click();
    await expect(trackHeader(guest, 'Track Control 5')).toBeVisible({ timeout: joinTimeout });
    expect(await titles(guest)).toEqual(['guest in room']);

    await guest.getByTitle('Room participants', { exact: true }).click();
    await guest.getByTitle('Leave session', { exact: true }).click();
    await expect(guest.getByText(note)).toHaveCount(0);
    expect(await titles(guest)).toEqual(['guest in room']);
    signaling.assertExpectedMessages();
  } finally {
    await Promise.all([guestContext.close(), hostContext.close()]);
  }
});
