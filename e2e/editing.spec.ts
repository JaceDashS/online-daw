import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { importQaProject, qaProject, test, trackHeader } from './fixtures/sequencer';

// Format 0, one quarter note on a track named "Duet".
const duetMidi = '4d546864000000060000000101e04d54726b0000001500ff03044475657400903c608360803c0000ff2f00';
const midiInput = 'input[type=file][accept=".mid,.midi"]';
const jsonInput = 'input[type=file][accept=".json"]';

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
