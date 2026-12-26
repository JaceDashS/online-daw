import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { importQaProject, qaProject, test, trackHeader } from './fixtures/sequencer';

// Format 0, one quarter note on a track named "Duet".
const duetMidi = '4d546864000000060000000101e04d54726b0000001500ff03044475657400903c608360803c0000ff2f00';
const midiInput = 'input[type=file][accept=".mid,.midi"]';
const jsonInput = 'input[type=file][accept=".json,.zip"]';

const note = (page: Page, pitch: number) => page.locator(`[data-note-pitch="${pitch}"]`);
const clip = (page: Page, id: string) => page.locator(`[data-part-id="${id}"]`);

async function openClipWithBothNotes(page: Page) {
  await importQaProject(page);
  await clip(page, 'qa-short-1').dblclick();
  await note(page, 60).scrollIntoViewIfNeeded();
  await note(page, 60).click();
  await note(page, 64).click({ modifiers: ['Control'] });
}

async function expectStarts(page: Page, first: number, second: number) {
  await expect(note(page, 60)).toHaveAttribute('data-note-start', String(first));
  await expect(note(page, 64)).toHaveAttribute('data-note-start', String(second));
}

test('modifier chords do not trigger the plain letter shortcuts', async ({ page }) => {
  await importQaProject(page);
  await clip(page, 'qa-short-1').click();
  const quantize = page.getByRole('button', { name: 'Quantize', exact: true });
  const showMixer = page.getByTitle('Show Mixer', { exact: true });
  if (await showMixer.isVisible()) await showMixer.click();
  const piano = page.locator('[data-mixer-channel]').filter({ has: page.getByText('QA Piano', { exact: true }) });
  const solo = piano.getByTitle('Solo', { exact: true });
  const mute = piano.locator('button[title^="Mute"]');
  await page.keyboard.press('Control+s');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.keyboard.press('Control+q');
  await page.keyboard.press('Control+m');
  await page.keyboard.press('Alt+s');
  await expect(solo).toHaveAttribute('aria-pressed', 'false');
  await expect(mute).toHaveAttribute('aria-pressed', 'false');
  await expect(quantize).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('s');
  await expect(solo).toHaveAttribute('aria-pressed', 'true');
});

test('undo and redo in the editor accept uppercase key values', async ({ page }) => {
  await openClipWithBothNotes(page);
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-note-pitch]')).toHaveCount(0);
  // Caps Lock는 Ctrl+Z의 key 값을 대문자로 보낸다.
  await page.keyboard.press('Control+Z');
  await expect(page.locator('[data-note-pitch]')).toHaveCount(2);
  await page.keyboard.press('Control+Shift+Z');
  await expect(page.locator('[data-note-pitch]')).toHaveCount(0);
});

test('arrow keys move a note group without changing its shape and undo as one edit', async ({ page }) => {
  await openClipWithBothNotes(page);
  await page.keyboard.press('ArrowRight');
  await expectStarts(page, 120, 600);
  await page.keyboard.press('Control+z');
  await expectStarts(page, 0, 480);
});

test('mouse drag stops the whole group at the clip end and previews the result', async ({ page }) => {
  await openClipWithBothNotes(page);
  const first = (await note(page, 60).boundingBox())!;
  const second = (await note(page, 64).boundingBox())!;
  const beat = second.x - first.x;
  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2);
  await page.mouse.down();
  await page.mouse.move(second.x + second.width / 2 + beat * 0.6, second.y + second.height / 2, { steps: 8 });
  // 조각 길이 960틱에서 뒤 노트의 끝은 840틱이므로 그룹은 120틱(한 박의 1/4)만 움직인다.
  await expect.poll(async () => Math.round(((await note(page, 60).boundingBox())!.x - first.x) / beat * 480)).toBe(120);
  await expect.poll(async () => Math.round(((await note(page, 64).boundingBox())!.x - second.x) / beat * 480)).toBe(120);
  await page.mouse.up();
  await expectStarts(page, 120, 600);
});

test('a note drag released outside the piano roll ends', async ({ page }) => {
  await openClipWithBothNotes(page);
  const first = (await note(page, 60).boundingBox())!;
  const title = (await page.getByRole('heading', { name: 'MIDI Editor', exact: true }).boundingBox())!;
  await page.mouse.move(first.x + 5, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(first.x + 15, first.y + first.height / 2, { steps: 4 });
  await page.mouse.move(title.x + 2, title.y + 2, { steps: 4 });
  await page.mouse.up();
  const released = await note(page, 60).boundingBox();
  await page.mouse.move(first.x + 200, first.y + first.height / 2, { steps: 4 });
  expect(await note(page, 60).boundingBox()).toEqual(released);
});

test('Enter that confirms composed text does not submit the save dialog', async ({ page }) => {
  await importQaProject(page);
  await page.getByTitle('File operations').hover();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Project Name:' });
  await name.fill('노래');
  for (const key of ['Enter', 'Escape']) {
    await name.evaluate((input, pressed) => input.dispatchEvent(
      new KeyboardEvent('keydown', { key: pressed, isComposing: true, bubbles: true })), key);
    await expect(name).toBeVisible();
  }
  await name.press('Escape');
  await expect(name).toBeHidden();
});

test('the File menu closes when a native MIDI load asks how to import', async ({ page }) => {
  await page.addInitScript(content => {
    Object.assign(window, { electronAPI: {
      loadFile: async () => ({ canceled: false, kind: 'binary', content, fileName: 'duet.mid' }),
    } });
  }, Buffer.from(duetMidi, 'hex').toString('base64'));
  await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  const file = page.getByTitle('File operations');
  await file.dispatchEvent('click');
  await page.getByRole('button', { name: 'Load MIDI', exact: true }).dispatchEvent('click');
  await expect(page.getByRole('button', { name: 'Load', exact: true })).toBeVisible();
  await expect(file).toHaveAttribute('aria-expanded', 'false');
});

test('a slow project read does not replace a file opened after it', async ({ page }) => {
  await page.addInitScript(() => {
    const read = FileReader.prototype.readAsText;
    FileReader.prototype.readAsText = function (blob, encoding) {
      if (blob instanceof File && blob.name === 'slow.json') {
        setTimeout(() => { read.call(this, blob, encoding); Object.assign(window, { slowRead: true }); }, 1500);
      } else read.call(this, blob, encoding);
    };
  });
  await importQaProject(page);
  const slow = JSON.parse(readFileSync(qaProject, 'utf8'));
  slow.tracks[0].name = 'Stale file';
  await page.locator(jsonInput).setInputFiles({ name: 'slow.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(slow)) });
  await page.locator(jsonInput).setInputFiles(qaProject);
  await page.waitForFunction(() => 'slowRead' in window);
  await page.waitForTimeout(300);
  await expect(trackHeader(page, 'QA Piano')).toBeVisible();
  await expect(trackHeader(page, 'Stale file')).toHaveCount(0);
});

test('one undo removes every clip of a merged MIDI import', async ({ page }) => {
  await importQaProject(page);
  // 두 트랙에 같은 음을 하나씩 담은 Format 1 파일이다.
  const lane = '4d54726b0000000d00903c608360803c0000ff2f00';
  await page.locator(midiInput).setInputFiles({ name: 'two.mid', mimeType: 'audio/midi',
    buffer: Buffer.from(`4d546864000000060001000201e0${lane}${lane}`, 'hex') });
  await page.getByText('Start as new project').click();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const imported = page.locator('[data-part-id^="part-"]');
  await expect(imported).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(imported).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await expect(imported).toHaveCount(2);
});

test('an imported violin with a pitch bend names its program, sets the volume and plays', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await importQaProject(page);
  // program 40, CC7 60, 한 음과 그 사이의 피치 벤드
  const lane = '4d54726b0000001700c02800b0073c00903c648170e000608170803c0000ff2f00';
  await page.locator(midiInput).setInputFiles({ name: 'violin.mid', mimeType: 'audio/midi',
    buffer: Buffer.from(`4d546864000000060001000101e0${lane}`, 'hex') });
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  await expect(trackHeader(page, 'Track 1')).toBeVisible();
  await expect(page.locator('select[title^="MIDI:"]')).toHaveAttribute('title', /MIDI: Violin\. Plays as Strings here/);
  await expect(page.locator('input[type="range"][data-track-id]').first()).toHaveValue('60');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForTimeout(800);
  expect(errors).toEqual([]);
});

for (const [mpqn, shown] of [[497925, '120.5'], [545455, '110']] as const) test(`leaving the BPM field without typing keeps an imported tempo shown as ${shown}`, async ({ page }) => {
  await importQaProject(page);
  const fractional = JSON.parse(readFileSync(qaProject, 'utf8'));
  fractional.timing.tempoMap[0].mpqn = mpqn;
  await page.locator(jsonInput).setInputFiles({ name: 'fractional.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(fractional)) });
  const bpm = page.locator('input[inputmode="numeric"]').first();
  await expect(bpm).toHaveValue(shown);
  await bpm.focus();
  await bpm.blur();
  await expect(bpm).toHaveValue(shown);
});

test('dragging the BPM value does not leave the field focused', async ({ page }) => {
  await importQaProject(page);
  const bpm = page.locator('input[inputmode="numeric"]').first();
  const box = (await bpm.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 30, { steps: 6 });
  await page.mouse.up();
  await expect(bpm).not.toHaveValue('120');
  await page.waitForTimeout(100);
  await expect(bpm).not.toBeFocused();
});

test('wheel over the BPM field changes the tempo without scrolling the toolbar', async ({ page }) => {
  await importQaProject(page);
  const input = page.locator('[class*="bpmControl"] input');
  const panel = page.locator('[class*="bpmControl"]').locator('xpath=..');
  await panel.evaluate(element => {
    const spacer = document.createElement('div');
    spacer.style.cssText = 'flex: none; height: 2000px; width: 1px;';
    const style = (element as HTMLElement).style;
    style.height = `${element.getBoundingClientRect().height}px`;
    style.overflow = 'auto';
    element.append(spacer);
  });
  expect(await panel.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await input.hover();
  await page.mouse.wheel(0, 100);
  await expect(input).toHaveValue('119');
  await page.waitForTimeout(300);
  expect(await panel.evaluate(element => element.scrollTop)).toBe(0);
});

test('a note resize that ends where it started keeps redo', async ({ page }) => {
  await openClipWithBothNotes(page);
  await page.keyboard.press('ArrowRight');
  await expectStarts(page, 120, 600);
  await page.keyboard.press('Control+z');
  await expectStarts(page, 0, 480);
  const box = (await note(page, 60).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width - 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 30, y, { steps: 4 });
  await expect.poll(async () => (await note(page, 60).boundingBox())!.width).toBeLessThan(box.width);
  await page.mouse.move(box.x + box.width - 2, y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press('Control+Shift+Z');
  await expectStarts(page, 120, 600);
});

test('quantize keeps a note that would snap past the clip end inside the clip', async ({ page }) => {
  await importQaProject(page);
  const project = JSON.parse(readFileSync(qaProject, 'utf8'));
  const [first, last] = project.midiParts.find((part: { id: string }) => part.id === 'qa-short-1').notes;
  first.startTick = 20;
  Object.assign(last, { startTick: 930, durationTicks: 30 });
  await page.locator(jsonInput).setInputFiles({ name: 'edge.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)) });
  await clip(page, 'qa-short-1').dblclick();
  await expectStarts(page, 20, 930);
  await note(page, 60).click();
  await note(page, 64).click({ modifiers: ['Control'] });
  await page.keyboard.press('Control+q');
  await expectStarts(page, 0, 930);
});

test('an open editor follows a project replacement and closes when its clip is gone', async ({ page }) => {
  await openClipWithBothNotes(page);
  const project = JSON.parse(readFileSync(qaProject, 'utf8'));
  const load = () => page.locator(jsonInput).setInputFiles({ name: 'next.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)) });
  const part = project.midiParts.find((item: { id: string }) => item.id === 'qa-short-1');
  part.notes[0].startTick = 240;
  await load();
  await expect(note(page, 60)).toHaveAttribute('data-note-start', '240');
  // 이전 프로젝트에서 고른 인덱스로 새 노트를 지우지 않는다.
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-note-pitch]')).toHaveCount(2);
  project.midiParts = project.midiParts.filter((item: { id: string }) => item !== part && item.id !== 'qa-short-1');
  await load();
  await expect(page.getByRole('heading', { name: 'MIDI Editor', exact: true })).toBeHidden();
});

test('a demo that arrives late does not replace a project opened meanwhile', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  let requested = false;
  await page.route('**/samples/midi-files/**', async route => {
    requested = true;
    await held;
    await route.continue();
  });
  await page.goto('/');
  await expect.poll(() => requested).toBe(true);
  await page.locator(jsonInput).setInputFiles(qaProject);
  await expect(clip(page, 'qa-short-1')).toBeVisible();
  const response = page.waitForResponse('**/samples/midi-files/**');
  release();
  await (await response).finished();
  await page.waitForTimeout(500);
  await expect(clip(page, 'qa-short-1')).toBeVisible();
  await expect(trackHeader(page, 'QA Piano')).toBeVisible();
});
