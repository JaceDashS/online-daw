import { expect, type Page } from '@playwright/test';
import { importQaProject, test } from './fixtures/sequencer';

// 툴바 컨트롤 중 가운데 점이 다른 요소에 가려졌거나 화면 밖인 것을 모은다.
const coveredControls = (page: Page) => page.evaluate(() => {
  const controls = [...document.querySelectorAll('[class*="_toolbarTop_"] :is(button, input, select, [class*="buttonWrapper"])')]
    .filter((element) => element.getBoundingClientRect().width > 0);
  const covered = controls.filter((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return !hit || !(element.contains(hit) || element.parentElement === hit);
  });
  return { count: controls.length, covered: covered.map((element) => element.getAttribute('title') || element.textContent || element.className) };
});

for (const theme of ['dark', 'light']) {
  test(`keeps every toolbar control reachable in the ${theme} theme`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('theme', value), theme);
    await importQaProject(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    // 1121px is the narrowest width that still shows the desktop layout.
    for (const hosting of [false, true]) {
      if (hosting) {
        await page.evaluate(async () => {
          const preview = await import('/src/utils/uiPreview.ts' as string);
          preview.setHostingPreview({ expiresAt: Date.now() + 600_000, sessionStatus: 'signed-out', guests: ['A', 'B'], allowing: false });
        });
      }
      for (const width of [1121, 1250, 1280, 1366, 1440, 1920]) {
        await page.setViewportSize({ width, height: 800 });
        for (const panel of ['Track List', 'Inspector', 'Mixer']) {
          await expect(page.getByTitle(new RegExp(`^(Show|Hide) ${panel}$`))).toBeVisible();
        }
        await expect.poll(async () => (await coveredControls(page)).covered, { message: `${width}px hosting=${hosting}` }).toEqual([]);
        expect((await coveredControls(page)).count).toBeGreaterThan(12);
      }
    }
  });
}

test('a room can be joined or cancelled with buttons in the narrow layout', async ({ page }) => {
  await importQaProject(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByTitle('Collaboration', { exact: true }).hover();
  await page.getByTitle('Join an existing session', { exact: true }).click();
  await expect(page.getByTitle('Join', { exact: true })).toBeDisabled();
  await page.getByPlaceholder('0000').fill('1234');
  await expect(page.getByTitle('Join', { exact: true })).toBeEnabled();
  await page.getByTitle('Cancel', { exact: true }).click();
  await expect(page.getByPlaceholder('0000')).toHaveCount(0);
});
