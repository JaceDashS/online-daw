import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import { importQaProject, qaProject, test } from './fixtures/sequencer';

/** Makes the panel around a control scrollable, wheels over the control and returns how far the panel moved. */
async function wheelOver(page: Page, control: Locator, panel: Locator, deltaY: number) {
  await panel.evaluate(element => {
    const spacer = document.createElement('div');
    spacer.style.cssText = 'flex: none; height: 2000px; width: 1px;';
    (element as HTMLElement).style.overflow = 'auto';
    element.append(spacer);
    element.scrollTop = 0;
  });
  await control.scrollIntoViewIfNeeded();
  await panel.evaluate(element => { element.scrollTop = 0; });
  await control.hover();
  await page.mouse.wheel(0, deltaY);
  await page.waitForTimeout(300);
  return panel.evaluate(element => element.scrollTop);
}

test('wheel changes mixer and time signature controls without scrolling or warnings', async ({ page }) => {
  const passiveWarnings: string[] = [];
  page.on('console', message => {
    if (message.text().includes('passive event listener')) passiveWarnings.push(message.text());
  });
  await importQaProject(page);

  const timeline = page.locator('[class*="timelinePosition"]');
  const [beats, beatUnit] = [timeline.locator('select').nth(0), timeline.locator('select').nth(1)];
  await expect(beats).toHaveValue('4');
  expect(await wheelOver(page, beats, timeline, 100)).toBe(0);
  await expect(beats).toHaveValue('5');
  expect(await wheelOver(page, beatUnit, timeline, 100)).toBe(0);
  await expect(beatUnit).toHaveValue('8');

  for (const channel of [
    page.locator('[data-mixer-channel]').first(),
    page.locator('[class*="masterChannel"]').filter({ has: page.locator('input[type="range"]') }).first(),
  ]) {
    const [volume, pan] = [channel.locator('input[type="range"]').nth(0), channel.locator('input[type="range"]').nth(1)];
    for (const slider of [volume, pan]) {
      const before = Number(await slider.inputValue());
      expect(await wheelOver(page, slider, channel, 100)).toBe(0);
      // One wheel step moves the slider by exactly one.
      await expect(slider).toHaveValue(String(before - 1));
    }
  }
  expect(passiveWarnings).toEqual([]);
});

test('a stored volume above 1.0 shows the loudest level and steps down from the top', async ({ page }) => {
  const project = JSON.parse(readFileSync(qaProject, 'utf8'));
  project.tracks[0].volume = 400 / 120;
  project.masterVolume = 400 / 120;
  await importQaProject(page);
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({
    name: 'loud.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });

  const header = page.locator('[class*="trackItem"]').filter({ has: page.getByText('QA Piano', { exact: true }) });
  const channel = page.locator('[data-mixer-channel="qa-track-1"]');
  const master = page.locator('[class*="masterChannel"]').filter({ has: page.locator('input[type="range"]') }).first();
  const stored = () => page.evaluate(async () => {
    const state = await import('/src/store/projectState.ts' as string);
    return [state.getProject().tracks[0].volume, state.getProject().masterVolume];
  });
  for (const area of [header, channel, master]) {
    await expect(area.getByText('+1.6 dB')).toBeVisible();
    await expect(area.locator('input[type="range"]').first()).toHaveValue('120');
  }

  // 맨 위에서 더 올려도 저장값은 그대로다.
  const slider = header.locator('input[type="range"]').first();
  await slider.hover();
  await page.mouse.wheel(0, -100);
  await page.waitForTimeout(300);
  expect(await stored()).toEqual([400 / 120, 400 / 120]);

  await page.mouse.wheel(0, 100);
  await expect(slider).toHaveValue('119');
  await expect(header.getByText('+1.5 dB')).toBeVisible();
  await expect(channel.getByText('+1.5 dB')).toBeVisible();
  expect(await stored()).toEqual([119 / 120, 400 / 120]);
});
