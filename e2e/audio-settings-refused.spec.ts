import { expect } from '@playwright/test';
import { importQaProject, test } from './fixtures/sequencer';

// 가짜 권한 창이 거절하게 해, 사용자가 마이크를 거절한 상태를 만든다.
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream=deny'] } });

test('explains a refused microphone and shows no level', async ({ page }) => {
  await importQaProject(page);
  await page.getByTitle('File operations').click();
  await page.getByRole('button', { name: 'Audio settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Audio settings' });
  await dialog.getByRole('button', { name: 'Use microphone' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Microphone access was refused.');
  await expect(dialog.getByRole('meter')).toHaveCount(0);
});
