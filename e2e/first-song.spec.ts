import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { importQaProject, qaProject, test } from './fixtures/sequencer';

const BAR = 1920;
const midiInput = 'input[type=file][accept=".mid,.midi"]';
const lane = (page: Page, index: number) => page.locator('[data-lane-track-id]').nth(index);
const parts = (page: Page) => page.locator('[data-part-id]');
const notes = (page: Page) => page.locator('[data-note-pitch]');

async function openApp(page: Page) {
  await page.goto('/');
  // 처음 불러오는 데모 곡이 뜬 뒤에 시작한다.
  await expect(parts(page).first()).toBeVisible();
}

async function newProject(page: Page, label: 'Empty' | 'Drums + Bass + Lead' | 'Demo song') {
  await page.getByTitle('File operations').hover();
  await page.getByRole('button', { name: label, exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Start a new project' });
  if (await confirm.isVisible()) await confirm.getByRole('button', { name: 'Start new' }).click();
}

/** 피아노 롤에서 보이는 곳의 (x 비율 위치, 음높이) 좌표를 구한다. */
async function rollPoint(page: Page, pitch: number, bars: number) {
  // 레인의 폭은 8마디 파트 전체이다.
  const laneBox = (await page.locator('[data-black-key]').nth(127 - pitch).boundingBox())!;
  return { x: laneBox.x + laneBox.width / 8 * bars, y: laneBox.y + laneBox.height / 2 };
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

/** 트랙 레인의 마디 위치. 기본 배율 50px/초, 120 BPM에서 한 마디는 100px이다. */
async function barPoint(page: Page, track: number, bar: number) {
  const box = (await lane(page, track).boundingBox())!;
  return { x: box.x + bar * 100 + 50, y: box.y + box.height / 2 };
}

test('an 8 bar loop can be made from New with visible controls only', async ({ page }) => {
  await openApp(page);
  await newProject(page, 'Drums + Bass + Lead');
  await expect(parts(page)).toHaveCount(3);
  await page.getByRole('button', { name: 'Draw', exact: true }).click();

  // 각 트랙의 파트를 열어 마디마다 음을 하나씩 놓는다.
  for (const [track, pitch] of [[0, 36], [1, 40], [2, 64]]) {
    await parts(page).nth(track).dblclick();
    await expect(page.locator('[data-black-key]').first()).toBeAttached();
    for (let bar = 0; bar < 8; bar++) {
      const point = await rollPoint(page, pitch, bar + 0.02);
      await page.mouse.click(point.x, point.y);
    }
    await expect(notes(page)).toHaveCount(8);
    const starts = await notes(page).evaluateAll(nodes => nodes.map(node => Number(node.getAttribute('data-note-start'))));
    expect(starts.map(start => Math.floor(start / BAR)).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(notes(page)).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('double-click on an empty lane adds a selected one bar part without overlapping', async ({ page }) => {
  await openApp(page);
  await newProject(page, 'Empty');
  await expect(parts(page)).toHaveCount(0);
  await expect(page.getByText('Double-click to add a part')).toBeVisible();

  const second = await barPoint(page, 0, 2);
  await page.mouse.dblclick(second.x, second.y);
  await expect(parts(page)).toHaveCount(1);
  await expect(page.getByText('Double-click to add a part')).toHaveCount(0);
  const box = (await parts(page).boundingBox())!;
  const laneBox = (await lane(page, 0).boundingBox())!;
  expect(Math.abs(box.x - laneBox.x - 200)).toBeLessThanOrEqual(2);
  expect(Math.abs(box.width - 100)).toBeLessThanOrEqual(2);
  await expect(parts(page)).toHaveClass(/clipSelected/);

  // 파트를 두 번 누르면 새 파트가 아니라 편집기가 열린다.
  await parts(page).dblclick();
  await expect(page.locator('[data-black-key]').first()).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(parts(page)).toHaveCount(1);
});

test('the draw tool drags parts over bars and keeps the other gestures', async ({ page }) => {
  await openApp(page);
  await newProject(page, 'Empty');
  await page.keyboard.press('2');
  const draw = page.getByRole('button', { name: 'Draw', exact: true });
  await expect(draw).toHaveAttribute('aria-pressed', 'true');
  const from = await barPoint(page, 0, 1);
  await drag(page, from, await barPoint(page, 0, 3));
  await expect(parts(page)).toHaveCount(1);
  expect(Math.abs((await parts(page).boundingBox())!.width - 300)).toBeLessThanOrEqual(2);
  await page.keyboard.press('1');
  await expect(draw).toHaveAttribute('aria-pressed', 'false');
  // 포인터에서는 빈 곳의 드래그가 파트를 만들지 않는다.
  await drag(page, await barPoint(page, 0, 5), await barPoint(page, 0, 7));
  await expect(parts(page)).toHaveCount(1);
});

test('new notes take the chosen length and a pencil drag sets it', async ({ page }) => {
  await openApp(page);
  await newProject(page, 'Drums + Bass + Lead');
  await parts(page).nth(2).dblclick();
  const length = page.getByLabel('Note length');
  await expect(length).toHaveValue('1/4');

  await length.selectOption('1/16');
  const first = await rollPoint(page, 60, 0.02);
  await page.mouse.dblclick(first.x, first.y);
  await expect(notes(page).first()).toHaveAttribute('data-note-duration', '120');

  await page.getByRole('button', { name: 'Draw', exact: true }).last().click();
  await drag(page, await rollPoint(page, 64, 0.01), await rollPoint(page, 64, 0.99));
  const drawn = Number(await page.locator('[data-note-pitch="64"]').getAttribute('data-note-duration'));
  expect(drawn).toBeGreaterThan(BAR * 0.9);
  expect(drawn).toBeLessThanOrEqual(BAR);

  await length.selectOption('last');
  const next = await rollPoint(page, 67, 2.02);
  await page.mouse.click(next.x, next.y);
  await expect(page.locator('[data-note-pitch="67"]')).toHaveAttribute('data-note-duration', String(drawn));
});

test('a drum part names its keys, marks silent ones and opens on the drum range', async ({ page }) => {
  await openApp(page);
  await newProject(page, 'Drums + Bass + Lead');
  await parts(page).nth(0).dblclick();
  const key = (pitch: number) => page.locator(`[data-piano-key="${pitch}"]`);
  await expect(key(36)).toHaveText(/Kick/);
  await expect(key(38)).toHaveText(/Snare/);
  await expect(key(42)).toHaveText(/Closed Hat/);
  await expect(key(36)).toBeInViewport();
  await expect(key(100)).toHaveAttribute('data-silent', 'true');
  await expect(page.locator('[data-black-key]').nth(127 - 100)).toHaveAttribute('data-silent', 'true');
  const label = (await key(36).boundingBox())!;
  const row = (await page.locator('[data-black-key]').nth(127 - 36).boundingBox())!;
  expect(Math.abs(label.y - row.y)).toBeLessThan(2);
});

test('the piano roll opens at the notes of the part or around C4', async ({ page }) => {
  await importQaProject(page);
  await page.locator('[data-part-id="qa-short-1"]').dblclick();
  await expect(page.locator('[data-note-pitch="60"]')).toBeInViewport();
  await expect(page.locator('[data-note-pitch="64"]')).toBeInViewport();
  await page.keyboard.press('Escape');

  await newProject(page, 'Drums + Bass + Lead');
  await parts(page).nth(2).dblclick();
  await expect(page.locator('[data-piano-key="60"]')).toBeInViewport();
});

test('a new track shows its instrument selector at the default height', async ({ page }) => {
  await openApp(page);
  await newProject(page, 'Empty');
  await page.getByTitle('Add Track').click();
  await page.getByRole('button', { name: 'Instrument', exact: true }).click();
  const rows = page.locator('[class*="trackItem"]');
  await expect(rows).toHaveCount(2);
  const instrument = rows.nth(1).locator('select');
  await expect(instrument).toBeVisible();
  const fits = await instrument.evaluate(node =>
    node.getBoundingClientRect().bottom <= node.closest('[class*="trackItem"]')!.getBoundingClientRect().bottom);
  expect(fits).toBe(true);
});

test('New starts fresh and asks before replacing work', async ({ page }) => {
  await importQaProject(page);
  await page.getByTitle('File operations').hover();
  await page.getByRole('button', { name: 'Empty', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Start a new project' });
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('[data-part-id="qa-short-1"]')).toBeVisible();

  await newProject(page, 'Empty');
  await expect(parts(page)).toHaveCount(0);
  await expect(page.locator('[data-lane-track-id]')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(parts(page)).toHaveCount(0);

  await newProject(page, 'Demo song');
  await expect(parts(page).first()).toBeVisible();
});

test('the shortcut list opens from the button and the ? key', async ({ page }) => {
  await openApp(page);
  const dialog = page.getByRole('dialog', { name: 'Shortcuts and gestures' });
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await expect(dialog.getByText('Draw tool on or off')).toBeVisible();
  await page.keyboard.press('q');
  await expect(page.getByRole('button', { name: 'Quantize', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Shift+Slash');
  await expect(dialog).toBeVisible();
});

/** 음표 하나를 가진 트랙을 count개 담은 MIDI 파일. */
function manyTrackMidi(count: number): Buffer {
  const track = (index: number) => {
    const name = Buffer.from(`Part ${index + 1}`);
    const body = Buffer.concat([Buffer.from([0, 0xff, 0x03, name.length]), name,
      Buffer.from('00903c608360803c0000ff2f00', 'hex')]);
    const header = Buffer.from('4d54726b00000000', 'hex');
    header.writeUInt32BE(body.length, 4);
    return Buffer.concat([header, body]);
  };
  const header = Buffer.from('4d546864000000060001000001e0', 'hex');
  header.writeUInt16BE(count, 10);
  return Buffer.concat([header, ...Array.from({ length: count }, (_, index) => track(index))]);
}

test('a file with more than 10 tracks asks which ones to import', async ({ page }) => {
  await openApp(page);
  await newProject(page, 'Empty');
  await page.locator(midiInput).setInputFiles({ name: 'many.mid', mimeType: 'audio/midi', buffer: manyTrackMidi(13) });
  const dialog = page.getByRole('dialog', { name: 'Choose tracks to import' });
  await expect(dialog).toContainText('This file has 13 tracks');
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(10);
  await expect(dialog.getByRole('checkbox', { name: /Part 11 / })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /Part 1 / }).uncheck();
  await dialog.getByRole('checkbox', { name: /Part 13 / }).check();
  await dialog.getByRole('button', { name: 'Import' }).click();
  await expect(page.locator('[data-lane-track-id]')).toHaveCount(10);
  await expect(page.getByText('Part 13', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Part 1', { exact: true })).toHaveCount(0);
});

test('the bottom buttons never cover the track list', async ({ page }) => {
  const project = JSON.parse(readFileSync(qaProject, 'utf8'));
  project.tracks = Array.from({ length: 10 }, (_, index) => ({ ...project.tracks[0], id: `t${index}`, name: `Track ${index + 1}` }));
  project.midiParts = [];
  await openApp(page);
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({ name: 'ten.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)) });
  const viewport = page.locator('[class*="trackViewport"]');
  const bar = page.locator('[data-bottom-bar]');
  const apart = async () => {
    const list = (await viewport.boundingBox())!;
    expect(list.y + list.height).toBeLessThanOrEqual((await bar.boundingBox())!.y + 0.5);
  };
  await apart();
  await lane(page, 0).hover();
  await page.mouse.wheel(0, 2000);
  // 끝까지 내리면 마지막 트랙 전체가 버튼 줄 위에 보인다.
  const last = page.locator('[class*="trackItem"]').last();
  await expect.poll(async () => {
    const box = (await last.boundingBox())!;
    return box.y + box.height <= (await bar.boundingBox())!.y;
  }).toBe(true);
  await apart();
});

test('the File and Collaboration menus open by click, keyboard and touch', async ({ page }) => {
  await openApp(page);
  for (const [name, entry] of [['File operations', 'Empty'], ['Collaboration', 'Host']]) {
    const button = page.getByTitle(name, { exact: true });
    const item = page.getByRole('button', { name: entry, exact: true });
    // 호버가 연 메뉴는 클릭해도 남고, 다시 클릭하면 닫힌다.
    await button.hover();
    await expect(item).toBeVisible();
    await button.click();
    await page.mouse.move(700, 600);
    await expect(item).toBeVisible();
    await button.click();
    await expect(item).toHaveCount(0);

    await button.click();
    await page.keyboard.press('Escape');
    await expect(item).toHaveCount(0);
    await button.click();
    await page.mouse.click(700, 600);
    await expect(item).toHaveCount(0);

    for (const key of ['Enter', 'Space']) {
      await button.focus();
      await page.keyboard.press(key);
      await expect(item).toBeVisible();
      await page.keyboard.press(key);
      await expect(item).toHaveCount(0);
    }
    await button.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Escape');
    await expect(item).toHaveCount(0);
    await expect(button).toBeFocused();
    await button.blur();
  }
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });

  test('a tap opens the File and Collaboration menus and a second tap closes them', async ({ page }) => {
    await openApp(page);
    for (const [name, entry] of [['File operations', 'Empty'], ['Collaboration', 'Host']]) {
      const button = page.getByTitle(name, { exact: true });
      const item = page.getByRole('button', { name: entry, exact: true });
      await button.tap();
      await expect(item).toBeVisible();
      await button.tap();
      await expect(item).toHaveCount(0);
      await button.tap();
      await page.touchscreen.tap(700, 600);
      await expect(item).toHaveCount(0);
    }
  });
});

test('the new keys stay out of the Todo tab, text fields and open dialogs', async ({ page }) => {
  await importQaProject(page);
  const draw = page.getByRole('button', { name: 'Draw', exact: true });
  const help = page.getByRole('dialog', { name: 'Shortcuts and gestures' });
  const unchanged = async () => {
    await page.keyboard.press('2');
    await page.keyboard.press('Shift+Slash');
    await expect(draw).toHaveAttribute('aria-pressed', 'false');
    await expect(help).toHaveCount(0);
  };

  await page.getByRole('tab', { name: 'Todo' }).click();
  await unchanged();
  await page.getByRole('button', { name: /^All/ }).click();
  await unchanged();
  await page.getByRole('textbox', { name: 'New todo' }).click();
  await unchanged();

  await page.getByRole('tab', { name: 'Effects' }).click();
  await page.keyboard.press('Control+s');
  const name = page.getByRole('dialog').getByRole('textbox');
  await expect(name).toBeFocused();
  await name.blur();
  await unchanged();
});
