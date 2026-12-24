import { appendFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import {
  collectedMetrics, environment, hideAndReturn, launch, loadApp, openMetrics, openPage, openProject,
  pauseAndResume, play, sleep, stopButton, stopToStart, writeProject,
} from './harness';
import type { BenchProjectOptions } from './project';
import { median, summarizeSession, summarizeWindow, type WindowData } from './stats';

export interface LongSessionOptions {
  project: BenchProjectOptions;
  durationSeconds: number;
  intervalSeconds: number;
  editSeconds: number;
  /** 곡이 끝나기 전에 정지하고 처음부터 다시 재생하는 간격 */
  restartSeconds: number;
  /** 재생 중에 일시정지했다가 다시 재생하는 간격 */
  pauseSeconds: number;
  headless: boolean;
  output: string;
}

const EXPECTED_ERRORS = ['VITE_NOTICE_APP_ID is not configured', 'status of 401 (Unauthorized)'];

const noteStarts = (page: Page) => page.locator('[data-note-pitch]')
  .evaluateAll((notes) => notes.map((note) => note.getAttribute('data-note-start')).join());

// 편집 창은 화면 전체를 덮어 재생 버튼을 가리므로, 편집할 때만 열고 닫는다.
async function openEditor(page: Page): Promise<void> {
  await page.locator('[data-part-id="bench-part-0-0"]').dblclick();
  await page.locator('[data-note-pitch]').first().waitFor();
  // 처음 배율은 파트 전체를 보여 주어 노트가 크기 조절 손잡이보다 좁고 선택되지 않는다.
  const zoom = page.getByText('Zoom:', { exact: true }).locator('..').locator('input[type=range]');
  await zoom.press('End');
  await zoom.blur();
}

async function closeEditor(page: Page): Promise<void> {
  // 트랙 삭제 버튼도 ×이지만 편집 창의 닫기 버튼에는 title이 없다.
  await page.locator('button:not([title]):not([aria-label]):text-is("×")').click();
  await page.locator('[data-note-pitch]').first().waitFor({ state: 'detached' });
}

async function selectNote(page: Page): Promise<void> {
  const note = page.locator('[data-note-pitch]').first();
  await note.scrollIntoViewIfNeeded();
  await note.click();
}

/** 노트를 옮겼다가 되돌리고, 한 트랙을 음소거했다가 푼다. 곡은 그대로이고 편집 기록만 쌓인다. */
async function edit(page: Page): Promise<void> {
  await openEditor(page);
  await selectNote(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await closeEditor(page);
  const mute = page.locator('[data-mixer-channel]').nth(1).locator('button[title^="Mute"]');
  await mute.click();
  await mute.click();
}

export async function runLongSession(options: LongSessionOptions): Promise<boolean> {
  // 결과는 한 줄씩 바로 써서 중간에 멈춰도 남긴다.
  const write = (line: object) => appendFileSync(options.output, JSON.stringify(line) + '\n');
  const session = await launch({ headless: options.headless, mute: false });
  const errors: string[] = [];
  let errorCount = 0;
  const watchErrors = (page: Page) => {
    const keep = (text: string) => {
      // 가짜 API의 비로그인 응답과 비워 둔 공지 설정은 예상한 오류다.
      if (EXPECTED_ERRORS.some((expected) => text.includes(expected))) return;
      errorCount += 1;
      if (errors.length < 20) errors.push(text.slice(0, 300));
    };
    page.on('pageerror', (error) => keep(String(error)));
    page.on('console', (message) => { if (message.type() === 'error') keep(message.text()); });
  };
  let failed = 0;
  try {
    let page = await openPage(session);
    watchErrors(page);
    let cdp = await openMetrics(page);
    write({ type: 'header', environment: environment(session.version, options.headless), options: { ...options, output: undefined } });
    await loadApp(page);
    await openProject(page, writeProject(options.project));
    await sleep(1000);
    await page.evaluate(() => window.__bench.begin('idle'));
    await sleep(1500);
    const refreshMs = median((await page.evaluate(() => window.__bench.end())).frames) ?? 1000 / 60;

    let restarts = 0;
    let restartFailures = 0;
    /** Stop 한 번으로 처음 위치에 돌아가지 않은 횟수 */
    let stopKeptPosition = 0;
    let pauses = 0;
    /** 일시정지 뒤 Play를 눌러도 재생 위치가 움직이지 않은 횟수 */
    let resumeFailures = 0;
    let edits = 0;
    let editFailures = 0;
    let sampleIndex = 0;
    /** 다음 표본에 합칠 구간들. 일시정지와 재개 구간은 따로 모은다. */
    let steady: WindowData[] = [];
    let resumes: WindowData[] = [];
    const closeWindow = async (into: WindowData[]) => { into.push(await page.evaluate(() => window.__bench.end())); };
    const openWindow = () => page.evaluate(() => window.__bench.begin('session'));
    const takeSample = async (elapsedSeconds: number) => {
      const heap = await collectedMetrics(cdp);
      const snapshot = await page.evaluate(() => window.__bench.snapshot());
      const summary = steady.length ? summarizeSession(steady, resumes, refreshMs) : null;
      steady = [];
      resumes = [];
      const sample = {
        type: 'sample', index: sampleIndex++, elapsedSeconds: Math.round(elapsedSeconds),
        ...heap, ...snapshot, restarts, restartFailures, stopKeptPosition, pauses, resumeFailures, edits, editFailures, errors: errorCount,
        ...summary,
      };
      write(sample);
      console.log(`${sample.elapsedSeconds}s heap=${sample.heapMB}MB nodes=${sample.liveNodes} active=${sample.activeBufferSources + sample.activeOscillators} late=${summary?.lateSources ?? '-'} errors=${errorCount}`);
    };

    await takeSample(0);
    await play(page);
    const started = Date.now();
    const elapsed = () => (Date.now() - started) / 1000;
    let nextSample = options.intervalSeconds;
    let nextEdit = options.editSeconds;
    let nextRestart = options.restartSeconds;
    let nextPause = options.pauseSeconds;
    await openWindow();
    while (elapsed() < options.durationSeconds) {
      const next = Math.min(nextSample, nextEdit, nextRestart, nextPause, options.durationSeconds);
      await sleep(Math.max(0, (next - elapsed()) * 1000));
      if (elapsed() >= nextRestart) {
        await (async () => {
          if (!await stopToStart(page)) stopKeptPosition += 1;
          await play(page);
        })().then(() => { restarts += 1; }, (error) => {
          restartFailures += 1;
          errors.push(`restart failed: ${String(error).slice(0, 300)}`);
        });
        nextRestart += options.restartSeconds;
      }
      if (elapsed() >= nextPause) {
        await closeWindow(steady);
        await openWindow();
        await pauseAndResume(page).then(async (resumed) => {
          pauses += 1;
          if (resumed) return;
          resumeFailures += 1;
          // 멈춘 채로 두면 이후 표본이 재생 상태가 아니게 되므로 처음부터 다시 재생한다.
          await stopToStart(page);
          await play(page);
        }).catch((error) => {
          resumeFailures += 1;
          errors.push(`pause failed: ${String(error).slice(0, 300)}`);
        });
        await closeWindow(resumes);
        await openWindow();
        nextPause += options.pauseSeconds;
      }
      if (elapsed() >= nextEdit) {
        await edit(page).then(() => { edits += 1; }, async (error) => {
          editFailures += 1;
          errors.push(`edit failed: ${String(error).slice(0, 300)}`);
          await closeEditor(page).catch(() => {});
        });
        nextEdit += options.editSeconds;
      }
      if (elapsed() >= nextSample || elapsed() >= options.durationSeconds) {
        await closeWindow(steady);
        await takeSample(elapsed());
        await openWindow();
        nextSample += options.intervalSeconds;
      }
    }

    // 종료 점검
    const check = async (name: string, run: () => Promise<{ ok: boolean; detail: string }>) => {
      const result = await run().catch((error) => ({ ok: false, detail: String(error).slice(0, 300) }));
      if (!result.ok) failed += 1;
      write({ type: 'check', name, ...result });
      console.log(`check ${name}: ${result.ok ? 'ok' : 'FAILED'} (${result.detail})`);
    };
    const startedCount = () => page.evaluate(() => window.__bench.snapshot().startedSources);

    await check('stop', async () => {
      const reset = await stopToStart(page);
      if (!reset) stopKeptPosition += 1;
      await sleep(3000);
      const before = await startedCount();
      await sleep(1000);
      const snapshot = await page.evaluate(() => window.__bench.snapshot());
      const active = snapshot.activeBufferSources + snapshot.activeOscillators;
      const scheduled = snapshot.startedSources - before;
      return { ok: active === 0 && scheduled === 0, detail: `active=${active} scheduledAfterStop=${scheduled} firstStopReset=${reset}` };
    });
    await check('playAgain', async () => {
      const before = await startedCount();
      const start = await play(page);
      await sleep(3000);
      const scheduled = await startedCount() - before;
      return { ok: scheduled > 0, detail: `scheduled=${scheduled} startMs=${Math.round(start.scheduleMs)}` };
    });
    let original = '';
    await check('edit', async () => {
      await openEditor(page);
      await selectNote(page);
      original = await noteStarts(page);
      await page.keyboard.press('ArrowRight');
      await sleep(500);
      const changed = await noteStarts(page) !== original;
      return { ok: changed, detail: changed ? 'note moved' : 'note did not move' };
    });
    await check('undo', async () => {
      await page.keyboard.press('Control+z');
      await sleep(500);
      const restored = original !== '' && await noteStarts(page) === original;
      return { ok: restored, detail: restored ? 'note restored' : 'note not restored' };
    });
    await closeEditor(page).catch(() => {});
    await check('save', async () => {
      await page.keyboard.press('Control+s');
      const name = page.getByRole('textbox', { name: 'Project Name:' });
      await name.fill('bench-session');
      const downloads = page.waitForEvent('download', { timeout: 30_000 });
      await name.press('Enter');
      const download = await downloads;
      return { ok: true, detail: `downloaded ${download.suggestedFilename()}` };
    });
    await check('background', async () => {
      if (options.headless) return { ok: false, detail: 'not verifiable in headless mode' };
      const away = await hideAndReturn(session, 10, 5);
      page = away.page;
      watchErrors(page);
      cdp = await openMetrics(page);
      const hidden = summarizeWindow(away.hidden, refreshMs);
      const returned = summarizeWindow(away.returned, refreshMs);
      return {
        ok: away.hiddenState === 'hidden' && away.returnedState === 'visible' && returned.scheduledSources! > 0,
        detail: `hidden=${away.hiddenState} returned=${away.returnedState} hiddenScheduled=${hidden.scheduledSources} hiddenLate=${hidden.lateSources} returnedScheduled=${returned.scheduledSources} returnedLate=${returned.lateSources}`,
      };
    });
    await stopButton(page).click();
    await sleep(3000);
    steady = [];
    await takeSample(elapsed());
    failed += editFailures + restartFailures + resumeFailures > 0 ? 1 : 0;
    write({ type: 'end', failedChecks: failed, editFailures, restartFailures, stopKeptPosition, pauses, resumeFailures, errors });
  } catch (error) {
    write({ type: 'aborted', error: String(error), errors });
    throw error;
  } finally {
    await session.close();
  }
  return failed === 0;
}
