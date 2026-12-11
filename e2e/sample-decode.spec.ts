import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { importQaProject, test } from './fixtures/sequencer';

test('decodes every bundled Ogg sample as non-silent mono audio', async ({ page }) => {
  const root = fileURLToPath(new URL('../public/samples/', import.meta.url));
  const samples = await readdir(root, {
    recursive: true, withFileTypes: true,
  });
  const urls = samples
    .filter((file) => file.isFile() && file.name.endsWith('.ogg'))
    .map((file) => {
      const urlPath = relative(root, join(file.parentPath, file.name)).split(sep).join('/');
      return `/samples/${encodeURI(urlPath)}`;
    });
  expect(urls.some((url) => url.startsWith('/samples/pianos/'))).toBe(true);
  expect(urls.some((url) => url.startsWith('/samples/drums/'))).toBe(true);
  await page.goto('/');
  const failures = await page.evaluate(async (sampleUrls) => {
    const context = new OfflineAudioContext(1, 1, 48000);
    const failures: string[] = [];
    for (const url of sampleUrls) {
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (response.headers.get('content-type')?.includes('text/html')) throw new Error('Sample URL served the app page');
        const buffer = await context.decodeAudioData(await response.arrayBuffer());
        if (buffer.numberOfChannels !== 1 || buffer.length === 0
          || !buffer.getChannelData(0).some((value) => Math.abs(value) > 0)) {
          failures.push(`${url} did not produce non-silent mono audio`);
        }
      } catch (error) {
        failures.push(`${url} ${String(error)}`);
      }
    }
    return failures;
  }, urls.sort());
  expect(failures).toEqual([]);
});

test('shows one dismissible warning when the browser rejects sample previews', async ({ page }) => {
  await page.addInitScript(() => {
    AudioContext.prototype.decodeAudioData = () =>
      Promise.reject(new DOMException('Fixture decoder rejection', 'EncodingError'));
  });
  await importQaProject(page);
  await page.locator('[data-part-id="qa-short-1"]').dblclick();
  const warning = page.getByText(/^An instrument sample could not be decoded\./);

  async function preview(pitchLabel: string) {
    const key = page.getByText(pitchLabel, { exact: true }).locator('..');
    await key.hover();
    const failure = page.waitForEvent('console', (message) =>
      message.type() === 'error' && message.text().includes('[AudioEngine] Failed to load sample'));
    await page.mouse.down();
    try {
      await failure;
    } finally {
      await page.mouse.up();
    }
  }

  await preview('C4');
  await expect(warning).toHaveCount(1);
  await preview('C5');
  await expect(warning).toHaveCount(1);
  await warning.locator('..').getByRole('button', { name: 'Close' }).click();
  await expect(warning).toHaveCount(0);
  await preview('C6');
  await expect(warning).toHaveCount(0);
});
