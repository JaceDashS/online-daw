import { expect } from '@playwright/test';
import { test } from './fixtures/sequencer';

test('a QA note survives later server checks', async ({ page }) => {
  await page.route('**/health', (route) => route.abort());
  await page.goto('/qa');
  await page.getByRole('button', { name: /SERVER/ }).first().click();
  const note = page.locator('#qa-note');
  await expect(note).toHaveValue(/서버 테스트를 보류/);
  await note.fill('my observation');

  const recheck = page.getByRole('button', { name: '서버 다시 확인' });
  await recheck.click();
  await expect(recheck).toBeEnabled();
  await expect(note).toHaveValue('my observation');

  await page.unroute('**/health');
  await recheck.click();
  await expect(page.getByText('ONLINE', { exact: true })).toBeVisible();
  await expect(note).toHaveValue('my observation');
});
