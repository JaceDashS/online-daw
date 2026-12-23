import { expect } from '@playwright/test';
import { importQaProject, test } from './fixtures/sequencer';

test('master fader shows the value of a replaced project', async ({ page }) => {
  await importQaProject(page);
  const fader = page.locator('[class*="masterChannel"] input[type="range"]').first();
  await expect(fader).toBeVisible();

  await page.evaluate(async () => {
    const path = '/src/store/projectStore.ts';
    const store = await import(/* @vite-ignore */ path);
    store.setProject({ ...structuredClone(store.getProject()), masterVolume: 0 });
  });

  await expect(fader).toHaveValue('0');
});
