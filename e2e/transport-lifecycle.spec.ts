import { expect } from '@playwright/test';
import { importQaProject, test } from './fixtures/sequencer';

test('stops the transport on pagehide and plays again after a back-forward cache restore', async ({ page }) => {
  await importQaProject(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();

  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  });
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();

  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('keeps playing when leaving the page is cancelled', async ({ page }) => {
  await importQaProject(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  await expect(pause).toBeVisible();

  // 사용자가 나가기를 취소하면 beforeunload 뒤에 pagehide가 오지 않는다.
  await page.evaluate(() => {
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  });
  await page.waitForTimeout(500);
  await expect(pause).toBeVisible();
});
