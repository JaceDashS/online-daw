import { expect, type Locator, type Page } from '@playwright/test';
import { importQaProject, test } from './fixtures/sequencer';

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
