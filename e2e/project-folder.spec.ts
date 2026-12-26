import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import { writeZip } from '../src/core/songStorage/zip';
import { wavBytes } from '../scripts/unit-tests/song-wav';
import { importQaProject, qaProject, test, trackHeader } from './fixtures/sequencer';

const fileButton = (page: Page) => page.getByTitle('File operations');
const saveDialog = (page: Page) => page.getByRole('dialog', { name: 'Save Project' });
const lossDialog = (page: Page) => page.getByRole('alertdialog', { name: 'Unsaved sound will be lost' });
const jsonInput = (page: Page) => page.locator('input[type=file][accept=".json,.zip"]');

/** 폴더 선택창 대신 OPFS의 폴더를 돌려줍니다. window.__pick으로 다음에 고를 폴더를 바꿉니다. */
async function stubPicker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = window as unknown as { __pick: string[]; __picks: number; __cancel: boolean };
    state.__pick = ['picked'];
    state.__picks = 0;
    state.__cancel = false;
    Object.assign(window, {
      showDirectoryPicker: async () => {
        if (state.__cancel) throw new DOMException('closed', 'AbortError');
        state.__picks++;
        let folder = await navigator.storage.getDirectory();
        for (const part of state.__pick) folder = await folder.getDirectoryHandle(part, { create: true });
        return folder;
      },
    });
  });
}

const pickNext = (page: Page, ...path: string[]) =>
  page.evaluate(next => Object.assign(window, { __pick: next }), path);

/** OPFS의 파일 목록과 크기 */
function listFiles(page: Page, root = 'picked'): Promise<Record<string, number>> {
  return page.evaluate(async (name) => {
    const found: Record<string, number> = {};
    type Folder = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> };
    const walk = async (folder: Folder, prefix: string) => {
      for await (const [entry, handle] of folder.entries()) {
        if (handle.kind === 'directory') await walk(handle as Folder, `${prefix}${entry}/`);
        else found[prefix + entry] = (await (handle as FileSystemFileHandle).getFile()).size;
      }
    };
    const list = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }) as Folder;
    // 저장은 파일을 바꿔 놓으므로, 훑는 사이에 사라지면 처음부터 다시 읽습니다.
    for (;;) {
      try {
        await walk(list, '');
        return found;
      } catch (error) {
        if ((error as DOMException).name !== 'NotFoundError') throw error;
        for (const key in found) delete found[key];
      }
    }
  }, root);
}

const readProject = (page: Page, folder: string) => page.evaluate(async (name) => {
  const picked = await (await navigator.storage.getDirectory()).getDirectoryHandle('picked');
  const file = await (await picked.getDirectoryHandle(name)).getFileHandle('project.json');
  return JSON.parse(await (await file.getFile()).text());
}, folder);

async function openFileMenu(page: Page, entry: string): Promise<void> {
  await fileButton(page).hover();
  await page.getByRole('button', { name: entry, exact: true }).click();
}

async function saveAs(page: Page, name: string): Promise<void> {
  await expect(saveDialog(page)).toBeVisible();
  await page.getByLabel('Project Name:').fill(name);
  await saveDialog(page).getByRole('button', { name: 'Save', exact: true }).click();
}

const location = async (page: Page) => {
  await fileButton(page).hover();
  return page.locator('[data-save-location]');
};

async function renameTrack(page: Page, from: string, to: string): Promise<void> {
  // 열린 File 메뉴가 트랙 목록을 가립니다.
  await page.mouse.move(800, 600);
  await expect(page.locator('[data-save-location]')).toHaveCount(0);
  await trackHeader(page, from).getByText(from, { exact: true }).dblclick();
  const input = page.locator('[data-track-id] input[type="text"]');
  await input.fill(to);
  await input.press('Enter');
  await expect(trackHeader(page, to)).toBeVisible();
}

const newEmptyProject = async (page: Page) => {
  await fileButton(page).hover();
  await page.locator('[data-new-project="empty"]').click();
  const confirm = page.getByRole('button', { name: 'Start new' });
  if (await confirm.isVisible()) await confirm.click();
  await expect(page.locator('[data-part-id]')).toHaveCount(0);
};

/** 앱의 소리 저장소에 직접 넣고, 저장에 남도록 조각이 쓰게 합니다. */
const addSound = (page: Page, frames = 4000) => page.evaluate(async (bytes) => {
  const path = '/src/core/sounds/soundStore.ts';
  const store = await import(/* @vite-ignore */ path);
  const id = await store.addSound(new Uint8Array(bytes),
    { originalName: 'take.wav', extension: 'wav', sampleRate: 8000, channels: 1, frames: (bytes.length - 44) / 2 }) as string;
  const [edits, audio] = await Promise.all(['/src/store/actions/userEdits.ts', '/src/domain/audio/audioClips.ts']
    .map(module => import(/* @vite-ignore */ module)));
  const track = audio.createAudioTrack('Voice');
  edits.addTracksByUser([track], [], [{
    id: `clip-${id}`, trackId: track.id, soundId: id, startTick: 0, offsetSeconds: 0, durationSeconds: 0.5,
    gain: 1, fadeInSeconds: 0, fadeOutSeconds: 0,
  }]);
  return id;
}, [...wavBytes(frames)]);

async function soundZip(): Promise<Buffer> {
  const project = JSON.parse(await readFile(qaProject, 'utf8'));
  const wav = wavBytes(4000);
  project.audioFiles = [{
    id: 'take-1', file: 'take-1.wav', originalName: 'take.wav', sampleRate: 8000, channels: 1, frames: 4000, byteLength: wav.length,
  }];
  // 저장에는 조각이 쓰는 소리만 남습니다.
  project.tracks.push({
    id: 'voice', name: 'Voice', kind: 'audio', instrument: 'audio', volume: 0.8, pan: 0, effects: [], solo: false, mute: false,
    mutedBySolo: false,
  });
  project.audioClips = [{
    id: 'clip-take-1', trackId: 'voice', soundId: 'take-1', startTick: 0, offsetSeconds: 0, durationSeconds: 0.5,
    gain: 1, fadeInSeconds: 0, fadeOutSeconds: 0,
  }];
  const zip = await writeZip([
    { name: 'Band/project.json', data: new Blob([JSON.stringify(project)]) },
    { name: 'Band/audio/take-1.wav', data: new Blob([wav]) },
  ]);
  return Buffer.from(await zip.arrayBuffer());
}

const openZip = async (page: Page, buffer: Buffer, name = 'Band.zip') =>
  jsonInput(page).setInputFiles({ name, mimeType: 'application/zip', buffer });

test('the first save makes a folder, later saves write to it without asking, and it loads back', async ({ page }) => {
  await stubPicker(page);
  await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await newEmptyProject(page);
  await expect(await location(page)).toHaveText('Not saved yet');

  await page.keyboard.press('Control+s');
  await expect(saveDialog(page)).toContainText('A new folder project is made in the place you choose next.');
  await saveAs(page, 'My Song');
  await expect(page.getByText('Saved to folder “My Song”.')).toBeVisible();
  expect(Object.keys(await listFiles(page)).sort()).toEqual(['My Song/project.json', 'My Song/song.mid']);
  await expect(await location(page)).toHaveText('Folder: My Song');

  await renameTrack(page, 'Track 1', 'Second take');
  await page.keyboard.press('Control+s');
  await expect.poll(async () => (await readProject(page, 'My Song')).tracks[0].name).toBe('Second take');
  await expect(saveDialog(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __picks: number }).__picks)).toBe(1);

  await newEmptyProject(page);
  await expect(await location(page)).toHaveText('Not saved yet');
  await pickNext(page, 'picked', 'My Song');
  await openFileMenu(page, 'Load Project Folder');
  await expect(trackHeader(page, 'Second take')).toBeVisible();
  await expect(await location(page)).toHaveText('Folder: My Song');
  await renameTrack(page, 'Second take', 'Third take');
  await page.keyboard.press('Control+s');
  await expect.poll(async () => (await readProject(page, 'My Song')).tracks[0].name).toBe('Third take');
});

test('a taken folder name gets a free one, and closing the picker saves nothing', async ({ page }) => {
  await stubPicker(page);
  await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await page.evaluate(async () => {
    const picked = await (await navigator.storage.getDirectory()).getDirectoryHandle('picked', { create: true });
    const taken = await picked.getDirectoryHandle('Taken', { create: true });
    const writable = await (await taken.getFileHandle('mine.txt', { create: true })).createWritable();
    await writable.write('keep');
    await writable.close();
  });
  await page.evaluate(() => Object.assign(window, { __cancel: true }));
  await page.keyboard.press('Control+s');
  await saveAs(page, 'Taken');
  await expect(await location(page)).toHaveText('Not saved yet');
  expect(await listFiles(page)).toEqual({ 'Taken/mine.txt': 4 });

  await page.evaluate(() => Object.assign(window, { __cancel: false }));
  await page.keyboard.press('Control+s');
  await saveAs(page, 'Taken');
  await expect(await location(page)).toHaveText('Folder: Taken (2)');
  const files = await listFiles(page);
  expect(files['Taken/mine.txt']).toBe(4);
  expect(Object.keys(files).sort()).toEqual(['Taken (2)/project.json', 'Taken (2)/song.mid', 'Taken/mine.txt']);
});

test('Save As makes a new folder with a full copy of the sounds and continues there', async ({ page }) => {
  await stubPicker(page);
  await importQaProject(page);
  await openZip(page, await soundZip());
  await expect(await location(page)).toHaveText('Zip file: Band.zip');
  await page.mouse.move(800, 600);
  await page.keyboard.press('Control+s');
  await saveAs(page, 'First');
  await expect(await location(page)).toHaveText('Folder: First');

  await page.mouse.move(800, 600);
  await openFileMenu(page, 'Save As');
  await saveAs(page, 'Copy');
  await expect(await location(page)).toHaveText('Folder: Copy');
  const files = await listFiles(page);
  expect(files['First/audio/take-1.wav']).toBe(8044);
  expect(files['Copy/audio/take-1.wav']).toBe(8044);
  expect((await readProject(page, 'Copy')).audioFiles).toHaveLength(1);
});

test('a refused write permission saves nothing and says so', async ({ page }) => {
  await stubPicker(page);
  await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await newEmptyProject(page);
  await page.keyboard.press('Control+s');
  await saveAs(page, 'Locked');
  await expect(await location(page)).toHaveText('Folder: Locked');
  await renameTrack(page, 'Track 1', 'Not written');
  await page.evaluate(() => Object.assign(FileSystemHandle.prototype, {
    queryPermission: async () => 'prompt',
    requestPermission: async () => 'denied',
  }));
  const message = new Promise<string>(resolve => page.once('dialog', dialog => {
    resolve(dialog.message());
    void dialog.accept();
  }));
  await page.keyboard.press('Control+s');
  expect(await message).toContain('writing to the folder was not allowed');
  expect((await readProject(page, 'Locked')).tracks[0].name).toBe('Track 1');
  await expect(await location(page)).toHaveText('Folder: Locked');
});

test('a removed folder is reported and Save asks for a place again', async ({ page }) => {
  await stubPicker(page);
  await importQaProject(page);
  await openZip(page, await soundZip());
  await expect(await location(page)).toHaveText('Zip file: Band.zip');
  await page.keyboard.press('Control+s');
  await saveAs(page, 'Gone');
  await expect(await location(page)).toHaveText('Folder: Gone');
  await page.evaluate(async () => {
    const picked = await (await navigator.storage.getDirectory()).getDirectoryHandle('picked');
    await picked.removeEntry('Gone', { recursive: true });
  });
  await page.mouse.move(800, 600);
  await page.keyboard.press('Control+s');
  await expect(saveDialog(page).locator('[data-save-notice]')).toContainText('moved, renamed or deleted');
  expect(await listFiles(page)).toEqual({});
  await saveAs(page, 'Gone');
  await expect.poll(async () => (await listFiles(page))['Gone/audio/take-1.wav']).toBe(8044);
});

test('unsaved sound is warned about before the project is replaced or the page closed', async ({ page }) => {
  await stubPicker(page);
  await importQaProject(page);
  const blocksClosing = () => page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(await blocksClosing()).toBe(false);
  await addSound(page);
  expect(await blocksClosing()).toBe(true);

  await fileButton(page).hover();
  await page.locator('[data-new-project="empty"]').click();
  const newDialog = page.getByRole('dialog', { name: 'Start a new project' });
  await expect(newDialog).toContainText('sound that has not been saved');
  await newDialog.getByRole('button', { name: 'Cancel' }).click();

  await jsonInput(page).setInputFiles(qaProject);
  await expect(lossDialog(page)).toBeVisible();
  await lossDialog(page).getByRole('button', { name: 'Cancel' }).click();
  await page.keyboard.press('Control+s');
  await saveAs(page, 'Kept');
  await expect(await location(page)).toHaveText('Folder: Kept');
  expect(await blocksClosing()).toBe(false);
  await jsonInput(page).setInputFiles(qaProject);
  await expect(await location(page)).toHaveText('File: qa-project.json');
  await expect(lossDialog(page)).toHaveCount(0);

  await addSound(page);
  await jsonInput(page).setInputFiles(qaProject);
  await lossDialog(page).getByRole('button', { name: 'Replace anyway' }).click();
  await expect.poll(blocksClosing).toBe(false);
});

test('a recovered project opens with its sounds marked as missing', async ({ page }) => {
  await stubPicker(page);
  await importQaProject(page);
  await addSound(page);
  await page.waitForTimeout(3000);
  page.on('dialog', dialog => void dialog.accept());
  await page.reload();
  const recovery = page.getByRole('dialog', { name: 'Recover unsaved work' });
  await recovery.getByRole('button', { name: 'Recover' }).click();
  await expect(page.getByText('1 sound of this project is missing.')).toHaveCount(1);
  await expect(await location(page)).toContainText('1 missing sound');
});

test('a browser without folder access downloads a zip and opens it again', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { showDirectoryPicker: undefined }));
  await importQaProject(page);
  await openZip(page, await soundZip());
  await expect(await location(page)).toHaveText('Zip file: Band.zip');
  await expect(page.getByRole('button', { name: 'Save As', exact: true })).toHaveCount(0);
  await page.mouse.move(800, 600);
  await page.keyboard.press('Control+s');
  await expect(saveDialog(page)).toContainText('This browser cannot save to a folder.');
  const download = page.waitForEvent('download');
  await saveAs(page, 'Packed');
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('Packed.zip');
  const bytes = await readFile(await saved.path());
  expect(bytes.includes('Packed/audio/take-1.wav')).toBe(true);
  expect(bytes.includes('Packed/song.mid')).toBe(true);

  await jsonInput(page).setInputFiles(qaProject);
  await openZip(page, bytes, 'Packed.zip');
  await expect(await location(page)).toHaveText('Zip file: Packed.zip');
  await expect(page.locator('[data-save-location]')).not.toContainText('missing');

  const message = new Promise<string>(resolve => page.once('dialog', dialog => {
    resolve(dialog.message());
    void dialog.accept();
  }));
  await openZip(page, bytes.subarray(0, bytes.length - 40), 'Broken.zip');
  expect(await message).toContain('damaged');
  await expect(page.locator('[data-save-location]')).toHaveText('Zip file: Packed.zip');
});

test('an old json file is saved as before until it holds sound', async ({ page }) => {
  await stubPicker(page);
  await importQaProject(page);
  await page.keyboard.press('Control+s');
  await expect(saveDialog(page)).toContainText('qa-project.json');
  const download = page.waitForEvent('download', file => file.suggestedFilename() === 'qa-project.json');
  await saveDialog(page).getByRole('button', { name: 'Save', exact: true }).click();
  const stored = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(stored.audioFiles).toBeUndefined();
  expect(await listFiles(page)).toEqual({});

  await addSound(page);
  await page.keyboard.press('Control+s');
  await expect(saveDialog(page).locator('[data-save-notice]')).toHaveText('qa-project.json cannot hold sound, so this project needs a folder.');
  await saveAs(page, 'qa-project');
  await expect(await location(page)).toHaveText('Folder: qa-project');
});

test('the desktop app saves through the folder calls of the main process', async ({ page }) => {
  await page.addInitScript(() => {
    const files: Record<string, number> = {};
    const grant = { id: 'granted', name: 'Desk', path: 'D:/Music/Desk' };
    Object.assign(window, {
      __files: files,
      electronAPI: { songFolder: {
        create: async () => grant,
        open: async () => null,
        size: async (_id: string, file: string) => files[file] ?? null,
        read: async () => null,
        write: async (_id: string, file: string, data: ArrayBuffer) => { files[file] = data.byteLength; },
        remove: async (_id: string, file: string) => { delete files[file]; },
      } },
    });
  });
  await importQaProject(page);
  await addSound(page);
  await page.keyboard.press('Control+s');
  await saveAs(page, 'Desk');
  await expect(await location(page)).toHaveText('Folder: D:/Music/Desk');
  const files = await page.evaluate(() => Object.keys((window as unknown as { __files: object }).__files));
  expect(files).toHaveLength(3);
});
