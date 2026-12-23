import { expect, type Page } from '@playwright/test';
import { importQaProject, test } from './fixtures/sequencer';

async function openLongPart(page: Page) {
  await importQaProject(page);
  await page.locator('[data-part-id="qa-long-1"]').dblclick();
  const note = page.locator('[data-note-pitch="55"]');
  await note.scrollIntoViewIfNeeded();
  // Zoom in far enough to leave room for several horizontal wheel steps.
  await note.hover();
  await page.keyboard.down('Alt');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Alt');
  await page.waitForTimeout(300);
  const roll = page.locator('[class*="pianoRollContainer"]');
  await roll.evaluate((node) => { node.scrollLeft = 0; });
  return roll;
}

test('a wheel over the velocity area wins right after a piano roll scroll', async ({ page }) => {
  const roll = await openLongPart(page);
  const scrollLeft = () => roll.evaluate((node) => node.scrollLeft);
  // Both wheel events are dispatched in one task, inside the momentum blocking window.
  const positions = await page.evaluate(async () => {
    const container = document.querySelector('[class*="pianoRollContainer"]')!;
    const velocity = document.querySelector('[class*="velocityGraphContainer"]')!;
    const wheel = (target: Element) => target.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, shiftKey: true, bubbles: true, cancelable: true }));
    wheel(container);
    const afterRoll = container.scrollLeft;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    wheel(velocity);
    return { afterRoll, afterVelocity: container.scrollLeft };
  });
  expect(positions.afterRoll).toBeGreaterThan(0);
  expect(positions.afterVelocity).toBeGreaterThan(positions.afterRoll);
  await page.waitForTimeout(400);
  expect(await scrollLeft()).toBe(positions.afterVelocity);
});

test('quick horizontal wheel steps leave the piano roll scrollable', async ({ page }) => {
  const roll = await openLongPart(page);
  // A trackpad sends the next step before the previous one has settled.
  await page.evaluate(() => {
    const container = document.querySelector('[class*="pianoRollContainer"]')!;
    for (let i = 0; i < 2; i++) {
      container.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, shiftKey: true, bubbles: true, cancelable: true }));
    }
  });
  await page.waitForTimeout(600);
  await expect(roll).not.toHaveCSS('overflow', 'hidden');
});
