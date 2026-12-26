import type { Page } from '@playwright/test';
import { trackHeader } from '../../e2e/fixtures/sequencer';
import { createSignalingFixture } from '../../e2e/fixtures/signaling';
import {
  collectedMetrics, hideAndReturn, installProbe, launch, loadApp, measure, openMetrics, openPage,
  openProject, performanceMetrics, play, signInAdmin, sleep, stopButton, stopToStart, writeProject,
  type LaunchOptions, type Session,
} from './harness';
import { appOrigin } from '../../e2e/fixtures/origins';
import { createBenchProject, sampledOnsets, type BenchProjectOptions } from './project';
import { median, prefixed, summarizeWindow, type Metrics, type WindowData } from './stats';

export interface RunOptions extends LaunchOptions {
  project: BenchProjectOptions;
  playSeconds: number;
  hiddenSeconds: number;
}

export interface RunResult {
  metrics: Metrics;
  browserVersion: string;
  /** 원자료: 구간별 프레임·예약 여유·렌더 시간 */
  windows: WindowData[];
}

const DEFAULT_REFRESH_MS = 1000 / 60;

async function withSession<T>(options: LaunchOptions, run: (session: Session) => Promise<T>): Promise<T> {
  const session = await launch(options);
  try {
    return await run(session);
  } finally {
    await session.close();
  }
}

/** 앱을 열고 프로젝트를 불러온 뒤, 재생하지 않는 상태의 화면 주기를 잰다. */
async function prepare(page: Page, project: BenchProjectOptions) {
  const loadMs = await loadApp(page);
  const loadTasks = await page.evaluate((time) => window.__bench.longTasksBefore(time), loadMs);
  const openProjectMs = await openProject(page, writeProject(project));
  await sleep(1000);
  const idle = await measure(page, 'idle', () => sleep(1500));
  const refreshMs = median(idle.frames) ?? DEFAULT_REFRESH_MS;
  return { loadMs, loadTasks, openProjectMs, idle, refreshMs, onsets: sampledOnsets(createBenchProject(project)) };
}

export type MeterMode = 'on' | 'off' | 'hidden';

/** 조합 시나리오와 미터 비교가 함께 쓰는 한 번의 측정. `meters`가 없으면 화면을 바꾸지 않는다. */
export function runLoad(options: RunOptions, meters?: MeterMode): Promise<RunResult> {
  return withSession(options, async (session) => {
    const page = await openPage(session);
    const cdp = await openMetrics(page);
    if (meters) await signInAdmin(page);
    const prepared = await prepare(page, options.project);
    // 믹서를 숨기면 레벨 미터 구독이 모두 사라져 분석기 읽기 루프가 멈춘다.
    if (meters === 'hidden') await page.getByTitle('Hide Mixer', { exact: true }).click();
    // 개발자 패널의 스위치는 믹서를 그대로 두고 미터만 끈다.
    if (meters === 'off') {
      const toggle = page.getByText('METER', { exact: true }).locator('..').getByRole('button');
      await toggle.click();
      await toggle.filter({ hasText: '[OFF]' }).waitFor();
    }
    const loaded = await collectedMetrics(cdp);

    const cold = await play(page);
    const before = await performanceMetrics(cdp);
    const atPlayStart = await page.evaluate(() => window.__bench.snapshot());
    const playing = await measure(page, 'playing', () => sleep(options.playSeconds * 1000));
    const after = await performanceMetrics(cdp);
    const atPlayEnd = await page.evaluate(() => window.__bench.snapshot());
    const playingHeap = await collectedMetrics(cdp);
    const firstStopReset = await stopToStart(page);
    await sleep(500);
    const warm = await play(page);
    await sleep(500);
    await stopButton(page).click();
    await sleep(2000);
    const stoppedHeap = await collectedMetrics(cdp);
    const stopped = await page.evaluate(() => window.__bench.snapshot());

    const seconds = (playing.to - playing.from) / 1000;
    const metrics: Metrics = {
      firstStopResetsPosition: firstStopReset ? 1 : 0,
      initialLoadMs: Math.round(prepared.loadMs),
      initialLoadLongTaskMs: prepared.loadTasks.reduce((total, value) => total + value, 0),
      openProjectMs: Math.round(prepared.openProjectMs),
      refreshMs: Math.round(prepared.refreshMs * 100) / 100,
      samplesReadyMs: cold.samplesReadyMs === null ? null : Math.round(cold.samplesReadyMs),
      decodedSamples: cold.decodedSamples,
      firstPlayScheduleMs: Math.round(cold.scheduleMs),
      firstPlayAudibleMs: Math.round(cold.audibleMs),
      warmPlayScheduleMs: Math.round(warm.scheduleMs),
      warmPlayAudibleMs: Math.round(warm.audibleMs),
      ...prefixed('playing', summarizeWindow(playing, prepared.refreshMs, prepared.onsets)),
      'playing.mainThreadBusyPercent': Math.round((after.taskSeconds - before.taskSeconds) / seconds * 1000) / 10,
      'playing.scriptPercent': Math.round((after.scriptSeconds - before.scriptSeconds) / seconds * 1000) / 10,
      'playing.stylePercent': Math.round((after.styleSeconds - before.styleSeconds) / seconds * 1000) / 10,
      'playing.layoutPercent': Math.round((after.layoutSeconds - before.layoutSeconds) / seconds * 1000) / 10,
      'playing.analyserReadsPerSecond': Math.round((atPlayEnd.analyserReads - atPlayStart.analyserReads) / seconds),
      'heapMB.loaded': loaded.heapMB,
      'heapMB.playing': playingHeap.heapMB,
      'heapMB.stopped': stoppedHeap.heapMB,
      domNodes: stoppedHeap.domNodes,
      'activeSources.playing': atPlayEnd.activeBufferSources + atPlayEnd.activeOscillators,
      'activeSources.stopped': stopped.activeBufferSources + stopped.activeOscillators,
      'liveAudioNodes.playing': atPlayEnd.liveNodes,
      'liveAudioNodes.stopped': stopped.liveNodes,
    };
    return { metrics, browserVersion: session.version, windows: [prepared.idle, playing] };
  });
}

export function runBackground(options: RunOptions): Promise<RunResult> {
  if (options.headless) throw new Error('The background scenario needs a headed window');
  // 소리를 끄면 브라우저가 소리 나는 탭으로 보지 않을 수 있어 음소거하지 않는다.
  return withSession({ headless: false, mute: false }, async (session) => {
    const page = await openPage(session);
    const prepared = await prepare(page, options.project);
    await play(page);
    const visible = await measure(page, 'visible', () => sleep(5000));
    const away = await hideAndReturn(session, options.hiddenSeconds, 5);
    const snapshot = await away.page.evaluate(() => window.__bench.snapshot());
    await stopButton(away.page).click();
    return {
      browserVersion: session.version,
      windows: [visible, away.hidden, away.returned],
      metrics: {
        hiddenStateConfirmed: away.hiddenState === 'hidden' ? 1 : 0,
        visibleStateRestored: away.returnedState === 'visible' ? 1 : 0,
        ...prefixed('visible', summarizeWindow(visible, prepared.refreshMs, prepared.onsets)),
        ...prefixed('hidden', summarizeWindow(away.hidden, prepared.refreshMs, prepared.onsets)),
        ...prefixed('returned', summarizeWindow(away.returned, prepared.refreshMs, prepared.onsets)),
        'activeSources.returned': snapshot.activeBufferSources + snapshot.activeOscillators,
      },
    };
  });
}

/** 호스트와 게스트가 재생하는 중에 게스트의 시그널링과 데이터 채널을 끊고 회복을 잰다. */
export function runReconnect(options: RunOptions): Promise<RunResult> {
  return withSession(options, async (session) => {
    const signaling = createSignalingFixture();
    const open = async () => {
      const context = await session.browser.newContext({
        baseURL: appOrigin, viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block',
      });
      await signaling.install(context);
      await installProbe(context);
      const page = await context.newPage();
      await loadApp(page);
      return page;
    };
    const host = await open();
    await openProject(host, writeProject(options.project));
    const guest = await open();
    const cdp = await openMetrics(guest);

    await host.getByTitle('Collaboration', { exact: true }).hover();
    await host.getByTitle('Start hosting a new session', { exact: true }).click();
    await host.getByTitle('Room participants', { exact: true }).click();
    await host.getByTitle('Allow participants to join for 1 minute', { exact: true }).click();
    await host.getByTitle('Room participants', { exact: true }).click();
    await guest.getByTitle('Collaboration', { exact: true }).hover();
    await guest.getByTitle('Join an existing session', { exact: true }).click();
    await guest.getByPlaceholder('0000').fill(signaling.roomCode);
    await guest.getByTitle('Join', { exact: true }).click();
    await guest.locator('[data-part-id="bench-part-0-0"]').waitFor({ timeout: 60_000 });

    const idle = await measure(guest, 'idle', () => sleep(1500));
    const refreshMs = median(idle.frames) ?? DEFAULT_REFRESH_MS;
    await play(host);
    await guest.waitForFunction(() => window.__bench.snapshot().startedSources > 0, undefined, { timeout: 60_000, polling: 100 });
    const before = await measure(guest, 'before', () => sleep(5000));

    const opens = await guest.evaluate(() => window.__bench.channelOpens.length);
    let reconnectMs = 0;
    const outage = await measure(guest, 'outage', async () => {
      const cutAt = await guest.evaluate(() => {
        window.__bench.cutSockets();
        return performance.now();
      });
      await host.evaluate(() => window.__bench.cutChannels());
      await guest.waitForFunction((count) => window.__bench.channelOpens.length > count, opens, { timeout: 90_000, polling: 50 });
      reconnectMs = await guest.evaluate((from) => window.__bench.channelOpens.at(-1)! - from, cutAt);
      // 새 상태를 받아 적용하고 다시 예약할 때까지 구간에 넣는다.
      await sleep(2000);
    });
    const after = await measure(guest, 'after', () => sleep(5000));

    // 트랙 추가는 10개에서 막히므로, 크기와 상관없이 할 수 있는 이름 변경으로 확인한다.
    await trackHeader(host, 'Bench 0').getByText('Bench 0', { exact: true }).dblclick();
    const name = host.getByRole('textbox', { name: 'Track name', exact: true });
    await name.fill('Bench renamed');
    const editAt = Date.now();
    await name.press('Enter');
    const synced = await trackHeader(guest, 'Bench renamed').waitFor({ timeout: 30_000 }).then(() => true, () => false);
    const editSyncMs = synced ? Date.now() - editAt : null;
    const heap = await collectedMetrics(cdp);
    const snapshot = await guest.evaluate(() => window.__bench.snapshot());
    await stopButton(host).click();
    await sleep(1000);

    return {
      browserVersion: session.version,
      windows: [before, outage, after],
      metrics: {
        reconnectMs: Math.round(reconnectMs),
        editSyncedAfterReconnect: synced ? 1 : 0,
        editSyncMs,
        ...prefixed('before', summarizeWindow(before, refreshMs)),
        ...prefixed('outage', summarizeWindow(outage, refreshMs)),
        ...prefixed('after', summarizeWindow(after, refreshMs)),
        // 2면 시그널링 소켓이 실제로 끊기고 다시 만들어진 것이다.
        'guest.sockets': snapshot.sockets,
        'guest.heapMB': heap.heapMB,
        'guest.activeSources': snapshot.activeBufferSources + snapshot.activeOscillators,
        'guest.liveAudioNodes': snapshot.liveNodes,
      },
    };
  });
}

/** 알고 있는 지연을 넣어 수치에 나타나는지 확인한다. */
export function runSelfCheck(options: RunOptions): Promise<RunResult> {
  return withSession(options, async (session) => {
    const page = await openPage(session);
    const prepared = await prepare(page, options.project);
    await play(page);
    await sleep(1000);
    const inject = (name: string, milliseconds: number) => measure(page, name, async () => {
      await sleep(1000);
      if (milliseconds) await page.evaluate((value) => window.__bench.block(value), milliseconds);
      await sleep(3000);
    });
    const baseline = await inject('baseline', 0);
    const short = await inject('block200', 200);
    // 기본 예약 여유(0.75초)보다 길게 막아야 예약 지연이 생긴다.
    const long = await inject('block1500', 1500);
    await stopButton(page).click();
    return {
      browserVersion: session.version,
      windows: [baseline, short, long],
      metrics: {
        ...prefixed('baseline', summarizeWindow(baseline, prepared.refreshMs, prepared.onsets)),
        ...prefixed('block200', summarizeWindow(short, prepared.refreshMs, prepared.onsets)),
        ...prefixed('block1500', summarizeWindow(long, prepared.refreshMs, prepared.onsets)),
      },
    };
  });
}
