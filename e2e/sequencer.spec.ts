import { expect } from '@playwright/test';
import { importQaProject, test, trackHeader } from './fixtures/sequencer';

test('loads the bundled demo and keeps Record disabled', async ({ page }) => {
  await page.goto('/');
  await expect(trackHeader(page, 'Jace - Glassy Snow')).toBeVisible();
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Recording unavailable' })).toBeDisabled();
});

test('drags a note one snap step and undoes it', async ({ page }) => {
  await importQaProject(page);
  const quantize = page.getByRole('button', { name: 'Quantize', exact: true });
  await expect(quantize).toHaveAttribute('aria-pressed', 'false');
  await quantize.click();
  await expect(quantize).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-part-id="qa-short-1"]').dblclick();
  const notes = page.locator('[data-note-pitch]');
  const middleC = notes.and(page.locator('[data-note-pitch="60"]'));
  const other = notes.and(page.locator('[data-note-pitch="64"]'));
  await expect(notes).toHaveCount(2);
  await expect(middleC).toHaveAttribute('data-note-start', '0');
  await expect(middleC).toHaveAttribute('data-note-duration', '360');
  await middleC.scrollIntoViewIfNeeded();
  const start = await middleC.boundingBox();
  const nextBeat = await other.boundingBox();
  expect(start).not.toBeNull();
  expect(nextBeat).not.toBeNull();
  if (!start || !nextBeat) throw new Error('Expected visible QA notes');
  const x = start.x + start.width / 2;
  const y = start.y + start.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + nextBeat.x - start.x, y, { steps: 8 });
  await page.mouse.up();
  await expect(middleC).toHaveAttribute('data-note-start', '480');
  await expect(middleC).toHaveAttribute('data-note-duration', '360');
  await expect(notes).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(middleC).toHaveAttribute('data-note-start', '0');
  await expect(middleC).toHaveAttribute('data-note-duration', '360');
  await expect(other).toHaveAttribute('data-note-start', '480');
  await expect(notes).toHaveCount(2);
});

test('keeps manual mute independent of automatic solo gates', async ({ page }) => {
  await importQaProject(page);
  const showMixer = page.getByTitle('Show Mixer', { exact: true });
  if (await showMixer.isVisible()) await showMixer.click();
  const channels = page.locator('[data-mixer-channel]');
  const piano = channels.filter({ has: page.getByText('QA Piano', { exact: true }) });
  const longPart = channels.filter({ has: page.getByText('QA Long Part', { exact: true }) });
  const mutePiano = piano.locator('button[title^="Mute"]');
  const muteLongPart = longPart.locator('button[title^="Mute"]');
  const soloLongPart = longPart.getByTitle('Solo', { exact: true });
  const soloPiano = piano.getByTitle('Solo', { exact: true });

  await mutePiano.click();
  await expect(mutePiano).toHaveAttribute('aria-pressed', 'true');
  await expect(mutePiano).toHaveAttribute('title', 'Mute (Manual)');
  await soloLongPart.click();
  await expect(soloLongPart).toHaveAttribute('aria-pressed', 'true');
  await expect(mutePiano).toHaveAttribute('title', 'Mute (Manual)');
  await soloLongPart.click();
  await expect(soloLongPart).toHaveAttribute('aria-pressed', 'false');
  await expect(mutePiano).toHaveAttribute('title', 'Mute (Manual)');
  await mutePiano.click();
  await soloPiano.click();
  await expect(soloPiano).toHaveAttribute('aria-pressed', 'true');
  await expect(muteLongPart).toHaveAttribute('title', 'Mute (Auto)');
  await expect(muteLongPart).toHaveAttribute('aria-pressed', 'true');
  await soloPiano.click();
  await expect(soloPiano).toHaveAttribute('aria-pressed', 'false');
  await expect(muteLongPart).toHaveAttribute('title', 'Mute');
  await expect(muteLongPart).toHaveAttribute('aria-pressed', 'false');
});
