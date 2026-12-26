import { expect } from '@playwright/test';
import { clockSamples, delayFirstClockStart, playButton, seconds } from './fixtures/clock';
import { importQaProject, test } from './fixtures/sequencer';

test('follows the audio clock and never goes back when the clock worker starts late', async ({ page }) => {
  await delayFirstClockStart(page, 800);
  await importQaProject(page);
  await playButton(page).click();
  // 첫 재생은 샘플을 불러온 뒤에 움직이므로 느린 실행에서는 기본 제한 5초가 모자란다.
  await expect.poll(() => seconds(page), { timeout: 15_000 }).toBeGreaterThan(2);

  const samples = await clockSamples(page);
  expect(samples.filter(sample => !sample.delivered).length).toBeGreaterThan(5);
  expect(samples.filter(sample => sample.delivered).length).toBeGreaterThan(5);

  const backward = samples.filter((sample, index) => index > 0 && sample.shown < samples[index - 1].shown);
  expect(backward).toEqual([]);

  // 화면 글자는 한 프레임 늦을 수 있어 가운데 값으로 비교한다.
  const errors = samples.map(sample => Math.abs(sample.shown - sample.expected)).sort((a, b) => a - b);
  expect(errors[Math.floor(errors.length / 2)]).toBeLessThan(0.1);
  expect(errors[Math.floor(errors.length * 0.95)]).toBeLessThan(0.3);
});
