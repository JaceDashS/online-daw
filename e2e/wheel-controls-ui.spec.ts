import { expect, type Locator, type Page } from '@playwright/test';
import { importQaProject, test, trackHeader } from './fixtures/sequencer';

/** Makes the panel around a control scrollable, wheels over the control and returns how far the panel moved. */
async function wheelOver(page: Page, control: Locator, panel: Locator, deltaY: number) {
  await panel.evaluate(element => {
    const spacer = document.createElement('div');
    spacer.style.cssText = 'position: absolute; top: 0; left: 0; height: 3000px; width: 1px;';
    (element as HTMLElement).style.overflow = 'auto';
    (element as HTMLElement).style.position = 'relative';
    element.append(spacer);
  });
  await control.scrollIntoViewIfNeeded();
  await panel.evaluate(element => { element.scrollTop = 0; });
  await control.hover();
  await page.mouse.wheel(0, deltaY);
  await page.waitForTimeout(300);
  return panel.evaluate(element => element.scrollTop);
}

test('wheel changes track sliders and zoom without scrolling or warnings', async ({ page }) => {
  const passiveWarnings: string[] = [];
  page.on('console', message => {
    if (message.text().includes('passive event listener')) passiveWarnings.push(message.text());
  });
  await importQaProject(page);
  // Tall tracks keep the volume and pan rows visible.
  const height = page.locator('[class*="trackListSection"] input[type="range"]').first();
  await height.fill(await height.getAttribute('max') ?? '200');
  const panel = page.locator('[class*="trackListSection"]');
  const sliders = trackHeader(page, 'QA Piano').locator('xpath=ancestor::*[.//input[@type="range"]][1]').locator('input[type="range"]');
  for (const slider of [sliders.nth(0), sliders.nth(1)]) {
    const before = Number(await slider.inputValue());
    expect(await wheelOver(page, slider, panel, 100)).toBe(0);
    await expect(slider).not.toHaveValue(String(before));
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  const zoom = page.locator('[class*="zoomControl"]');
  const before = Number(await zoom.locator('input').inputValue());
  await zoom.hover();
  await page.mouse.wheel(0, 100);
  await expect(zoom.locator('input')).toHaveValue(String(before - 5));
  // Alt+wheel zooms and Shift+wheel scrolls over the arrangement ruler.
  const ruler = page.locator('[class*="rulerContent"]').first();
  await ruler.hover({ position: { x: 300, y: 10 } });
  await page.keyboard.down('Alt');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Alt');
  await expect(zoom.locator('input')).toHaveValue(String(before));
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Shift');
  await expect.poll(() => page.locator('#timeline-scrollbar').evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
  expect(passiveWarnings).toEqual([]);
});

test('wheel over the piano roll zooms and scrolls without passive warnings', async ({ page }) => {
  const passiveWarnings: string[] = [];
  page.on('console', message => {
    if (message.text().includes('passive event listener')) passiveWarnings.push(message.text());
  });
  await importQaProject(page);
  await page.locator('[data-part-id="qa-long-1"]').dblclick();
  const note = page.locator('[data-note-pitch="55"]');
  await note.scrollIntoViewIfNeeded();
  const width = async () => (await note.boundingBox())?.width ?? 0;
  const before = await width();
  await note.hover();
  await page.keyboard.down('Alt');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Alt');
  await expect.poll(width).toBeGreaterThan(before);
  const left = async () => (await note.boundingBox())?.x ?? 0;
  // Shift+wheel over the velocity graph scrolls the piano roll as well.
  const rollLeft = await left();
  await page.locator('[class*="velocityGraphContainer"]').hover({ position: { x: 200, y: 10 } });
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Shift');
  await expect.poll(left).toBeLessThan(rollLeft);
  const startLeft = await left();
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 100);
  await page.keyboard.up('Shift');
  await expect.poll(left).toBeLessThan(startLeft);
  expect(passiveWarnings).toEqual([]);
});
