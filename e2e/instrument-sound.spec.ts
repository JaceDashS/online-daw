/**
 * 귀로 들을 수 없는 대신 악기 소리를 오프라인으로 렌더링해 확인합니다.
 * `INSTRUMENT_REPORT=1`이면 비용과 측정값을 출력하고 `tmp/sounds/`에 WAV를 씁니다.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

type Renderer = typeof import('./fixtures/instrumentRender');

const NEW_IDS = [
  'electric-piano', 'organ', 'mallet', 'acoustic-guitar', 'electric-guitar', 'pluck',
  'synth-bass', 'strings', 'brass', 'woodwind', 'choir',
];
const PLUCKED = ['electric-piano', 'mallet', 'acoustic-guitar', 'electric-guitar', 'pluck'];
const KEYS = [21, 36, 60, 84, 108];

async function open(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const path = '/e2e/fixtures/instrumentRender.ts';
    Object.assign(window, { renderer: await import(/* @vite-ignore */ path) });
  });
}

/** 브라우저에 올린 렌더러의 함수를 부릅니다. */
const call = <K extends Exclude<keyof Renderer, 'SYNTH_IDS'>>(page: Page, name: K, ...args: unknown[]) =>
  page.evaluate(([fn, values]) => {
    const renderer = (window as unknown as { renderer: Record<string, (...a: unknown[]) => unknown> }).renderer;
    return renderer[fn as string](...(values as unknown[]));
  }, [name, args] as const) as Promise<Awaited<ReturnType<Renderer[K]>>>;

test.describe.configure({ timeout: 180_000 });

test('every synth instrument plays in tune over the key range and follows pitch bend', async ({ page }) => {
  await open(page);
  for (const id of NEW_IDS) {
    const errors = await call(page, 'pitchErrors', id, KEYS);
    // Choir의 가장 낮은 음은 포먼트 배음이 기본음보다 흔들려 주기 대신 기본음 부분음을 봅니다.
    if (id === 'choir') errors[0] = await call(page, 'fundamentalPartialError', id, KEYS[0]);
    errors.forEach((cents, index) => expect(Math.abs(cents), `${id} key ${KEYS[index]}`).toBeLessThan(20));
    const [bent] = await call(page, 'pitchErrors', id, [60], 200);
    expect(Math.abs(bent), `${id} bent`).toBeLessThan(20);
  }
});

// Lead와 Pad의 loudness는 7 dB쯤 벌어져 있어 둘 다에서 3 dB 안일 수는 없습니다.
// 최대 진폭은 둘 모두와, loudness는 둘 중 하나와 3 dB 안이어야 합니다.
test('new instruments are as loud as Lead or Pad and a six note chord does not clip', async ({ page }) => {
  await open(page);
  const lead = await call(page, 'levels', 'lead', 60);
  const pad = await call(page, 'levels', 'pad', 60);
  for (const id of NEW_IDS) {
    const { lufs, peakDb } = await call(page, 'levels', id, 60);
    for (const reference of [lead, pad]) expect(Math.abs(peakDb - reference.peakDb), `${id} peak`).toBeLessThanOrEqual(3);
    expect(Math.min(Math.abs(lufs - lead.lufs), Math.abs(lufs - pad.lufs)), `${id} loudness`).toBeLessThanOrEqual(3);
    expect(await call(page, 'chordPeak', id, 127), `${id} chord`).toBeLessThan(1);
  }
});

// 렌더링이 많아 부하가 큰 컴퓨터에서 제한 시간을 넘기므로 악기를 나눕니다.
for (const ids of [NEW_IDS.slice(0, 4), NEW_IDS.slice(4, 8), NEW_IDS.slice(8)]) {
  test(`notes start, release and are cut without sample jumps: ${ids.join(', ')}`, async ({ page }) => {
    await open(page);
    for (const id of ids) {
      const result = await call(page, 'edges', id, 60);
      for (const onset of result.onsets) {
        expect(onset.before, `${id} before onset`).toBe(0);
        expect(onset.first, `${id} first samples`).toBeLessThan(0.005);
        expect(onset.step, `${id} onset step`).toBeLessThan(0.04);
      }
      for (const name of ['end', 'release', 'stop', 'loopEnd'] as const) {
        expect(result[name].ratio, `${id} ${name}`).toBeLessThan(1.3);
        expect(result[name].after, `${id} ${name} silence`).toBeLessThan(0.001);
      }
      expect(result.shortAfter, `${id} short note`).toBeLessThan(0.001);
      expect(result.middleRms, `${id} started inside a note`).toBeGreaterThan(0.002);
      // 감쇠 악기는 중간에서 시작하면 처음부터 친 소리보다 작아야 합니다.
      if (PLUCKED.includes(id)) expect(result.middleRms, `${id} decayed`).toBeLessThan(result.startRms);
    }
  });
}

// 떼는 시각은 어택 중, 감쇠 중, 지속 중입니다. 샘플은 어택(5 ms) 뒤로는 녹음이 감쇠합니다.
const OLDER: [id: string, midi: number, times: number[]][] = [
  ['bass', 60, [0.002, 0.05, 0.5]],
  ['pad', 60, [0.1, 0.32, 0.5]],
  ['lead', 60, [0.002, 0.04, 0.5]],
  ['piano', 60, [0.002, 0.05, 0.5]],
  ['drum', 49, [0.002, 0.05, 0.5]],
];

test('releasing a key or a preview of the older instruments does not step the level', async ({ page }) => {
  await open(page);
  for (const [id, midi, times] of OLDER) {
    for (const path of ['live', 'preview'] as const) {
      for (const at of times) {
        const result = await call(page, 'releaseEdge', id, midi, path, at);
        const label = `${id} ${path} ${at}s`;
        console.log(`release ${label}: step ${result.step.toFixed(3)}, ratio ${result.ratio.toFixed(2)}`);
        expect.soft(result.step, `${label} step`).toBeLessThan(0.1);
        expect.soft(result.ratio, `${label} ratio`).toBeLessThan(1.3);
        expect.soft(result.after, `${label} silence`).toBeLessThan(0.001);
      }
      for (const again of ['same', 'stop'] as const) {
        expect.soft(await call(page, 'secondFade', id, midi, path, again), `${id} ${path} ${again}`).toBeLessThan(1e-6);
      }
    }
  }
});

test('struck and plucked instruments decay while a key is held, the others keep sounding', async ({ page }) => {
  await open(page);
  for (const id of NEW_IDS) {
    const change = await call(page, 'heldDecay', id);
    if (PLUCKED.includes(id)) expect(change, id).toBeLessThan(-8);
    else expect(change, id).toBeGreaterThan(-4);
  }
});

test('the synth instruments have different spectra', async ({ page }) => {
  await open(page);
  const [closest] = await call(page, 'spectralDistances');
  expect(closest[2], `${closest[0]} and ${closest[1]}`).toBeGreaterThan(3);
});

test('measurement report and sound files', async ({ page }) => {
  test.skip(!process.env.INSTRUMENT_REPORT, 'Set INSTRUMENT_REPORT=1 to measure cost and write WAV files.');
  test.setTimeout(600_000);
  await open(page);
  const ids = [...NEW_IDS, 'bass', 'pad', 'lead'];
  const padCost = await call(page, 'cost', 'pad', 9);
  console.log('| instrument | cost vs pad | ms | nodes | LUFS 48/60/72 | peak dBFS | chord peak 100/127 | cents 21/36/60/84/108 |');
  for (const id of ids) {
    const cost = await call(page, 'cost', id, 9);
    const at = [] as { lufs: number; peakDb: number }[];
    for (const midi of [48, 60, 72]) at.push(await call(page, 'levels', id, midi));
    const chords = [await call(page, 'chordPeak', id, 100), await call(page, 'chordPeak', id, 127)];
    const cents = await call(page, 'pitchErrors', id, KEYS);
    if (id === 'choir') cents[0] = await call(page, 'fundamentalPartialError', id, KEYS[0]);
    console.log([
      '', id, (cost.milliseconds / padCost.milliseconds).toFixed(2), cost.milliseconds.toFixed(0),
      Object.entries(cost.nodes).map(([name, count]) => `${name} ${count}`).join(', '),
      at.map(value => value.lufs.toFixed(1)).join(' / '), at[1].peakDb.toFixed(1),
      chords.map(value => value.toFixed(2)).join(' / '), cents.map(value => value.toFixed(1)).join(' / '), '',
    ].join(' | ').trim());
    const edges = await call(page, 'edges', id, 60);
    console.log(`edges ${id}: end ${edges.end.ratio.toFixed(2)}, release ${edges.release.ratio.toFixed(2)}, `
      + `stop ${edges.stop.ratio.toFixed(2)}, loop ${edges.loopEnd.ratio.toFixed(2)}, `
      + `onset step ${Math.max(...edges.onsets.map(onset => onset.step)).toFixed(4)}, `
      + `held ${(await call(page, 'heldDecay', id)).toFixed(1)} dB`);
  }
  const piano = await call(page, 'edges', 'piano', 60);
  console.log(`edges piano: release ${piano.release.ratio.toFixed(2)}, stop ${piano.stop.ratio.toFixed(2)}`);
  const distances = await call(page, 'spectralDistances');
  console.log('closest spectra', distances.slice(0, 6).map(([a, b, value]) => `${a}~${b} ${value.toFixed(1)} dB`).join(', '));
  mkdirSync('tmp/sounds', { recursive: true });
  for (const id of ['piano', ...ids]) {
    writeFileSync(`tmp/sounds/${id}.wav`, Buffer.from(await call(page, 'phrase', id), 'base64'));
  }
});
