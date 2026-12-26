import { expect, type Page } from '@playwright/test';
import { corsHeaders, importQaProject, test } from './fixtures/sequencer';
import { apiOrigin } from './fixtures/origins';

// 진폭을 직접 정하려고 분석기 읽기를 바꾼다. 왼쪽과 오른쪽은 분배기의 출력 번호로 구별한다.
const stubAnalysers = () => {
  const view = window as unknown as { __levels: number[]; __reads: number };
  view.__levels = [0, 0];
  view.__reads = 0;
  const sides = new WeakMap<AudioNode, number>();
  const connect = AudioNode.prototype.connect as (this: AudioNode, ...args: unknown[]) => AudioNode;
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    if (args[0] instanceof AnalyserNode) sides.set(args[0], Number(args[1] ?? 0));
    return connect.apply(this, args);
  } as typeof AudioNode.prototype.connect;
  AnalyserNode.prototype.getFloatTimeDomainData = function (data: Float32Array) {
    view.__reads += 1;
    data.fill(view.__levels[sides.get(this) ?? 0]);
  };
};

// -60dB에서 0dB까지를 진폭으로 20등분한 값이므로, 켜지는 바는 진폭에 비례한다.
const LEVELS: [amplitude: number, bars: number][] = [
  [0, 0], [0.06, 2], [0.2, 4], [0.45, 9], [0.65, 13], [0.85, 17], [1, 20],
];

const meters = (page: Page) => page.locator('[data-level-meter]');
const master = (page: Page, side: 'left' | 'right') =>
  page.locator(`[class*="masterChannel"] [data-level-meter="${side}"]`);
const setLevels = (page: Page, left: number, right = left) =>
  page.evaluate((levels) => { (window as unknown as { __levels: number[] }).__levels = levels; }, [left, right]);
const reads = (page: Page) => page.evaluate(() => (window as unknown as { __reads: number }).__reads);

/** 맨 아래 바의 가운데 색 */
const bottomColor = (canvas: ReturnType<typeof meters>) => canvas.evaluate((element: HTMLCanvasElement) => {
  const [r, g, b] = element.getContext('2d')!.getImageData(element.width >> 1, element.height - 4, 1, 1).data;
  return `#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
});
const themeColor = (page: Page, name: string) =>
  page.evaluate((variable) => getComputedStyle(document.documentElement).getPropertyValue(variable).trim(), name);

async function openMixer(page: Page): Promise<void> {
  await page.addInitScript(stubAnalysers);
  await importQaProject(page);
  // 트랙의 분석기는 재생 엔진을 준비할 때 만들어진다.
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(meters(page).first()).toBeVisible();
  // 분석기는 첫 샘플을 불러온 뒤에 생기므로 그때까지 기다린다.
  await expect.poll(() => reads(page), { timeout: 15_000 }).toBeGreaterThan(0);
}

test('meters show fixed levels per side in both themes', async ({ page }) => {
  await openMixer(page);
  const first = page.locator('[data-mixer-channel] [data-level-meter="left"]').first();
  // 트랙의 분석기는 그 트랙의 샘플을 불러온 뒤에 생기므로 마스터보다 늦을 수 있다.
  await setLevels(page, 1);
  await expect(first).toHaveAttribute('data-bars', '20', { timeout: 15_000 });
  for (const [amplitude, bars] of LEVELS) {
    await setLevels(page, amplitude);
    for (const meter of [first, master(page, 'left'), master(page, 'right')]) {
      await expect(meter).toHaveAttribute('data-bars', String(bars));
    }
  }
  await setLevels(page, 0.2, 0.85);
  await expect(master(page, 'left')).toHaveAttribute('data-bars', '4');
  await expect(master(page, 'right')).toHaveAttribute('data-bars', '17');

  // 재생 중에 테마를 바꾸면 켜진 색과 꺼진 색이 모두 바뀐다.
  for (let i = 0; i < 2; i += 1) {
    await page.getByTitle(/Switch to (light|dark) mode/).click();
    await expect.poll(async () => await bottomColor(first) === await themeColor(page, '--meter-safe')).toBe(true);
    await setLevels(page, 0);
    await expect(first).toHaveAttribute('data-bars', '0');
    await expect.poll(async () => await bottomColor(first) === await themeColor(page, '--meter-off')).toBe(true);
    await setLevels(page, 0.2);
  }

  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await setLevels(page, 0);
  await expect(first).toHaveAttribute('data-bars', '0');
});

test('level changes alone commit nothing in React', async ({ page }) => {
  await page.addInitScript(() => {
    const view = window as unknown as { __commits: number; __REACT_DEVTOOLS_GLOBAL_HOOK__: object };
    view.__commits = 0;
    view.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      isDisabled: false, supportsFiber: true, renderers: new Map(),
      inject: () => 1, checkDCE() {}, onScheduleFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
      onCommitFiberRoot: () => { view.__commits += 1; },
    };
  });
  await openMixer(page);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  const commits = () => page.evaluate(() => (window as unknown as { __commits: number }).__commits);
  await expect.poll(commits).toBeGreaterThan(0);
  await page.mouse.move(1, 1);
  await page.waitForTimeout(1000);

  const before = await commits();
  for (const [amplitude, bars] of [...LEVELS].reverse()) {
    await setLevels(page, amplitude);
    await expect(master(page, 'left')).toHaveAttribute('data-bars', String(bars));
  }
  expect(await commits()).toBe(before);
});

test('a meter scrolled out of view shows the current level when it returns', async ({ page }) => {
  await openMixer(page);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.evaluate(async () => {
    const path = '/src/store/projectStore.ts';
    const store = await import(/* @vite-ignore */ path);
    const project = structuredClone(store.getProject());
    const [track] = project.tracks;
    project.tracks = Array.from({ length: 40 }, (_, i) => ({ ...track, id: `meter-${i}`, name: `Meter ${i}` }));
    project.midiParts = [];
    store.setProject(project);
  });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const channel = (index: number) => page.locator(`[data-mixer-channel="meter-${index}"] [data-level-meter="left"]`);
  const last = channel(39);

  await setLevels(page, 0.2);
  await expect(channel(0)).toHaveAttribute('data-bars', '4');
  // 화면 밖의 미터는 그리지 않는다.
  await expect(last).toHaveAttribute('data-bars', '0');
  await last.scrollIntoViewIfNeeded();
  await expect(last).toHaveAttribute('data-bars', '4');

  // 화면 밖에 있는 동안의 레벨과 테마 변경이 돌아올 때 반영된다.
  await setLevels(page, 0.85);
  await expect(last).toHaveAttribute('data-bars', '17');
  await page.getByTitle(/Switch to (light|dark) mode/).click();
  await expect(channel(0)).toHaveAttribute('data-bars', '4');
  await channel(0).scrollIntoViewIfNeeded();
  await expect(channel(0)).toHaveAttribute('data-bars', '17');
  await expect.poll(async () => await bottomColor(channel(0)) === await themeColor(page, '--meter-safe')).toBe(true);
});

test('hiding the mixer stops the analyser reads and showing it draws again', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openMixer(page);
  await setLevels(page, 0.45);
  await expect(master(page, 'left')).toHaveAttribute('data-bars', '9');

  await page.getByTitle('Hide Mixer', { exact: true }).click();
  await expect(meters(page)).toHaveCount(0);
  const stopped = await reads(page);
  await page.getByTitle(/Switch to (light|dark) mode/).click();
  await page.waitForTimeout(500);
  expect(await reads(page)).toBe(stopped);

  await page.getByTitle('Show Mixer', { exact: true }).click();
  await expect(master(page, 'left')).toHaveAttribute('data-bars', '9');
  expect(errors).toEqual([]);
});

test('the meter switch removes and restores the meters during playback', async ({ page }) => {
  await page.route(`${apiOrigin}/auth/session`, (route) => route.fulfill({
    status: 200,
    headers: corsHeaders,
    json: { user: { name: 'qa' }, csrfToken: 'qa', isAdmin: true, adminAccess: { monitor: 'read' } },
  }));
  await openMixer(page);
  await setLevels(page, 0.45);
  await expect(master(page, 'left')).toHaveAttribute('data-bars', '9');
  const toggle = page.getByText('METER', { exact: true }).locator('..').getByRole('button');

  await toggle.click();
  await expect(toggle).toHaveText('[OFF]');
  await expect(meters(page)).toHaveCount(0);
  const stopped = await reads(page);
  await page.waitForTimeout(500);
  expect(await reads(page)).toBe(stopped);

  await setLevels(page, 0.85);
  await toggle.click();
  await expect(toggle).toHaveText('[ON]');
  await expect(master(page, 'left')).toHaveAttribute('data-bars', '17');
});

test('party time moves the meters without any signal', async ({ page }) => {
  await openMixer(page);
  await page.evaluate(async () => {
    const path = '/src/store/projectStore.ts';
    const store = await import(/* @vite-ignore */ path);
    const project = structuredClone(store.getProject());
    project.tracks[0].name = 'Jace is cool.';
    store.setProject(project);
    const party = '/src/utils/partyTime.ts';
    (await import(/* @vite-ignore */ party)).checkAndUpdatePartyTime();
  });
  await expect.poll(() => master(page, 'left').getAttribute('data-bars').then(Number)).toBeGreaterThan(0);
});

/** 캔버스의 크기, 위치, 그려진 픽셀 */
const snapshot = (page: Page) => meters(page).evaluateAll((canvases) => (canvases as HTMLCanvasElement[]).map((canvas) => ({
  width: canvas.width,
  height: canvas.height,
  style: canvas.getAttribute('style'),
  bars: canvas.dataset.bars,
  image: canvas.toDataURL(),
})));

test('a change of the pixel ratio alone measures and draws the meters again', async ({ page }) => {
  await openMixer(page);
  await setLevels(page, 0.45);
  // 트랙의 분석기는 마스터보다 늦게 생길 수 있어, 트랙 미터가 켜진 뒤에 비교를 시작한다. 첫 재생은 샘플을 불러온 뒤에 시작하므로 느린 실행에서는 5초가 모자란다.
  const track = page.locator('[data-mixer-channel] [data-level-meter="left"]').first();
  await expect(track).toHaveAttribute('data-bars', '9', { timeout: 15_000 });
  const cdp = await page.context().newCDPSession(page);
  const setRatio = (deviceScaleFactor: number) => cdp.send('Emulation.setDeviceMetricsOverride', {
    ...page.viewportSize()!, deviceScaleFactor, mobile: false,
  });

  // 두 번 바꿔, 배율 감시가 한 번 알린 뒤에도 이어지는지 확인한다.
  for (const [ratio, amplitude, bars] of [[1.25, 0.85, '17'], [1.5, 0.2, '4']] as const) {
    await setRatio(ratio);
    await expect.poll(() => page.evaluate(() => window.devicePixelRatio)).toBe(ratio);
    await setLevels(page, amplitude);
    await expect(master(page, 'left')).toHaveAttribute('data-bars', bars);
    await page.waitForTimeout(300);
    const changed = await snapshot(page);

    await page.getByTitle('Hide Mixer', { exact: true }).click();
    await page.getByTitle('Show Mixer', { exact: true }).click();
    await expect(master(page, 'left')).toHaveAttribute('data-bars', bars);
    await page.waitForTimeout(300);
    expect(changed).toEqual(await snapshot(page));
  }
});

test('a fractional scale keeps the canvas on device pixels after horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 1000 });
  await openMixer(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 1000, deviceScaleFactor: 1.25, mobile: false });
  const viewport = page.locator('[data-meter-viewport]');
  // 창을 좁혀도 채널이 모두 보이면 스크롤할 수 없으므로 믹서의 너비를 줄인다.
  await viewport.evaluate((element: HTMLElement) => { element.style.width = '100px'; });
  const misalignment = () => meters(page).evaluateAll((canvases) => Math.max(...canvases.map((canvas) => {
    const left = canvas.getBoundingClientRect().left * window.devicePixelRatio;
    return Math.abs(left - Math.round(left));
  })));
  await expect.poll(misalignment).toBeLessThan(0.05);

  await viewport.evaluate((element) => { element.scrollLeft = 7; });
  expect(await viewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  await expect.poll(misalignment).toBeLessThan(0.05);
});
