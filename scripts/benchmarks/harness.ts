import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from '@playwright/test';
import { build, preview } from 'vite';
import { apiOrigin, appOrigin } from '../../e2e/fixtures/origins';
import { corsHeaders } from '../../e2e/fixtures/sequencer';
import { createBenchProject, type BenchProjectOptions } from './project';
import type { WindowData } from './stats';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const workDir = path.join(root, 'tmp', 'bench');
const distDir = path.join(workDir, 'dist');
const probePath = fileURLToPath(new URL('./probe.js', import.meta.url));
const windowSize = { width: 1460, height: 1100 };

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** React만 프로파일링 빌드로 바꾼 운영 빌드를 만들어 로컬에서 제공한다. */
export async function serveApp(skipBuild: boolean): Promise<() => Promise<void>> {
  Object.assign(process.env, {
    VITE_API_URL: apiOrigin,
    VITE_SITE_URL: appOrigin,
    VITE_NOTICE_APP_ID: '',
    VITE_LOGIN_HOSTS: '127.0.0.1',
    VITE_TURN_SERVER_URL: '',
  });
  if (!skipBuild || !existsSync(path.join(distDir, 'index.html'))) {
    await build({
      root,
      logLevel: 'error',
      resolve: { alias: [{ find: /^react-dom\/client$/, replacement: 'react-dom/profiling' }] },
      build: { outDir: distDir },
    });
  }
  const server = await preview({
    root,
    logLevel: 'error',
    build: { outDir: distDir },
    preview: { host: '127.0.0.1', port: Number(new URL(appOrigin).port), strictPort: true },
  });
  return () => server.close();
}

export interface LaunchOptions {
  headless: boolean;
  mute: boolean;
}

export interface Session {
  port: number;
  browser: Browser;
  version: string;
  close: () => Promise<void>;
}

/**
 * Chromium을 직접 띄우고 CDP로 붙는다.
 * Playwright가 실행하면 페이지가 항상 `visible`이 되므로, 숨김 상태를 재려면 잠시 떼어 낼 수 있어야 한다.
 */
export async function launch({ headless, mute }: LaunchOptions): Promise<Session> {
  const profile = path.join(workDir, 'profiles', `${process.pid}-${Date.now()}`);
  mkdirSync(profile, { recursive: true });
  const child = spawn(chromium.executablePath(), [
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-component-update',
    '--disable-background-networking',
    '--disable-field-trial-config',
    // 다른 창에 가려진 것은 무시하고, 최소화만 숨김으로 본다.
    '--disable-backgrounding-occluded-windows',
    '--force-device-scale-factor=1',
    `--window-size=${windowSize.width},${windowSize.height}`,
    ...(headless ? ['--headless=new'] : []),
    ...(mute ? ['--mute-audio'] : []),
    'about:blank',
  ], { stdio: 'ignore' });
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));

  const portFile = path.join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 30_000;
  let port = 0;
  while (!port) {
    if (Date.now() > deadline) {
      child.kill();
      throw new Error('Chromium did not open its debugging port (run `npm run test:e2e:install` once)');
    }
    await sleep(100);
    // 파일이 생겼어도 Chromium이 아직 쓰는 중이면 읽기가 실패하므로 다시 시도한다.
    try {
      port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
    } catch {
      port = 0;
    }
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  return {
    port,
    browser,
    version: browser.version(),
    close: async () => {
      const current = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null);
      const cdp = await current?.newBrowserCDPSession().catch(() => null);
      await cdp?.send('Browser.close').catch(() => {});
      const timer = setTimeout(() => child.kill(), 5000);
      await exited;
      clearTimeout(timer);
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}

export async function installProbe(context: BrowserContext): Promise<void> {
  await context.addInitScript({ path: probePath });
}

/** 협업을 쓰지 않는 시나리오의 페이지. API 요청만 가짜로 응답해 앱 파일 로딩에는 끼어들지 않는다. */
export async function openPage(session: Session): Promise<Page> {
  const context = session.browser.contexts()[0];
  await installProbe(context);
  await context.route(`${apiOrigin}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/health') return route.fulfill({ status: 200, headers: corsHeaders });
    if (pathname === '/auth/session') {
      return route.fulfill({ status: 401, headers: corsHeaders, json: { authenticated: false } });
    }
    return route.abort();
  });
  return context.pages()[0] ?? context.newPage();
}

/**
 * 개발자 패널은 관리자 세션에서만 보이므로, 세션 응답을 가짜 관리자로 바꾼다.
 * 패널의 비용이 비교에 끼지 않도록 비교하는 모든 변형에 똑같이 적용한다.
 */
export async function signInAdmin(page: Page): Promise<void> {
  await page.context().route(`${apiOrigin}/auth/session`, (route) => route.fulfill({
    status: 200,
    headers: corsHeaders,
    json: { user: { name: 'bench' }, csrfToken: 'bench', isAdmin: true, adminAccess: { monitor: 'read' } },
  }));
}

export function writeProject(options: BenchProjectOptions): string {
  mkdirSync(path.join(workDir, 'projects'), { recursive: true });
  const file = path.join(workDir, 'projects', `bench-${options.tracks}x${options.notes}.json`);
  writeFileSync(file, JSON.stringify(createBenchProject(options)));
  return file;
}

const slow = { timeout: 180_000, polling: 100 };

export async function loadApp(page: Page): Promise<number> {
  await page.goto(appOrigin);
  await page.waitForFunction(() => window.__bench.marks.partAt !== null, undefined, slow);
  return page.evaluate(() => window.__bench.marks.partAt!);
}

/** 파일 입력으로 프로젝트를 열고, 파일 선택부터 화면에 조각이 보일 때까지의 시간을 돌려준다. */
export async function openProject(page: Page, file: string): Promise<number> {
  await page.evaluate(() => window.__bench.watch('[data-part-id="bench-part-0-0"]', 'openedAt'));
  await page.locator('input[type=file][accept=".json"]').setInputFiles(file);
  await page.waitForFunction(() => window.__bench.marks.openedAt !== null, undefined, slow);
  return page.evaluate(() => window.__bench.marks.openedAt! - window.__bench.marks.openStartedAt!);
}

export const playButton = (page: Page) => page.getByRole('button', { name: 'Play', exact: true });
export const stopButton = (page: Page) => page.getByRole('button', { name: 'Stop', exact: true });

/** 재생 위치 표시(`m:ss.cc`) */
export const position = (page: Page) => page.getByText(/^\d+:\d\d\.\d\d$/).first().textContent();

/** 정지하고 처음 위치로 돌아갔는지 확인한다. */
export async function stopToStart(page: Page): Promise<boolean> {
  await stopButton(page).click();
  await sleep(300);
  return await position(page) === '0:00.00';
}

/** 재생 중에 일시정지했다가 다시 재생한다. 재생 위치가 다시 움직이면 true. */
export async function pauseAndResume(page: Page): Promise<boolean> {
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await sleep(500);
  const paused = await position(page);
  await playButton(page).click();
  await sleep(1500);
  return await position(page) !== paused;
}

export interface PlayStart {
  scheduleMs: number;
  audibleMs: number;
  /** 첫 재생에서 샘플을 새로 해석하지 않았으면 null */
  samplesReadyMs: number | null;
  decodedSamples: number;
}

export async function play(page: Page): Promise<PlayStart> {
  await playButton(page).click(slow);
  await page.waitForFunction(() => window.__bench.marks.firstStart !== null, undefined, slow);
  return page.evaluate(() => {
    const { marks } = window.__bench;
    return {
      ...marks.firstStart!,
      samplesReadyMs: marks.decodedAt === null ? null : marks.decodedAt - marks.clickAt!,
      decodedSamples: marks.decodeCount,
    };
  });
}

export async function measure(page: Page, name: string, during: () => Promise<unknown>): Promise<WindowData> {
  await page.evaluate((label) => window.__bench.begin(label), name);
  await during();
  return page.evaluate(() => window.__bench.end());
}

export interface HeapSample {
  heapMB: number;
  domNodes: number;
  documents: number;
  eventListeners: number;
  taskSeconds: number;
  scriptSeconds: number;
  layoutSeconds: number;
  styleSeconds: number;
}

export async function openMetrics(page: Page): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  return cdp;
}

export async function performanceMetrics(cdp: CDPSession): Promise<HeapSample> {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const value = (name: string) => metrics.find((metric) => metric.name === name)?.value ?? 0;
  return {
    heapMB: Math.round(value('JSHeapUsedSize') / 1024 / 1024 * 100) / 100,
    domNodes: value('Nodes'),
    documents: value('Documents'),
    eventListeners: value('JSEventListeners'),
    taskSeconds: value('TaskDuration'),
    scriptSeconds: value('ScriptDuration'),
    layoutSeconds: value('LayoutDuration'),
    styleSeconds: value('RecalcStyleDuration'),
  };
}

/** 가비지 컬렉션 뒤의 값. 마무리 콜백이 돌아 살아 있는 노드 수가 갱신되도록 잠시 기다린다. */
export async function collectedMetrics(cdp: CDPSession): Promise<HeapSample> {
  await cdp.send('HeapProfiler.collectGarbage');
  await sleep(250);
  await cdp.send('HeapProfiler.collectGarbage');
  return performanceMetrics(cdp);
}

export interface HiddenResult {
  page: Page;
  hidden: WindowData;
  returned: WindowData;
  /** 숨긴 동안의 `document.visibilityState` */
  hiddenState: string;
  returnedState: string;
}

/** Playwright를 떼고 창을 최소화했다가 되돌린다. 구간 자료는 순수 CDP로 모은다. */
export async function hideAndReturn(
  session: Session, hiddenSeconds: number, returnSeconds: number,
): Promise<HiddenResult> {
  await session.browser.close();
  const targets = await (await fetch(`http://127.0.0.1:${session.port}/json/list`)).json() as
    { type: string; url: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((item) => item.type === 'page' && item.url.startsWith(appOrigin));
  if (!target) throw new Error('App page not found');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0;
  const pending = new Map<number, (message: { result?: unknown; error?: { message: string } }) => void>();
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    pending.get(message.id)?.(message);
  };
  const send = <T>(method: string, params: object = {}) => new Promise<T>((resolve, reject) => {
    pending.set(++id, (message) => message.error ? reject(new Error(message.error.message)) : resolve(message.result as T));
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async <T>(expression: string) =>
    (await send<{ result: { value: T } }>('Runtime.evaluate', { expression, returnByValue: true })).result.value;

  const { windowId } = await send<{ windowId: number }>('Browser.getWindowForTarget');
  const setState = (windowState: string) => send('Browser.setWindowBounds', { windowId, bounds: { windowState } });
  await setState('minimized');
  await sleep(500);
  await evaluate('__bench.begin("hidden")');
  await sleep(hiddenSeconds * 1000);
  const hiddenState = await evaluate<string>('document.visibilityState');
  const hidden = await evaluate<WindowData>('__bench.end()');
  await evaluate('__bench.begin("returned")');
  await setState('normal');
  await send('Page.bringToFront');
  await sleep(returnSeconds * 1000);
  const returnedState = await evaluate<string>('document.visibilityState');
  const returned = await evaluate<WindowData>('__bench.end()');
  socket.close();

  session.browser = await chromium.connectOverCDP(`http://127.0.0.1:${session.port}`);
  const page = session.browser.contexts()[0].pages().find((item) => item.url().startsWith(appOrigin))!;
  return { page, hidden, returned, hiddenState, returnedState };
}

/** 기기 이름과 사용자 이름은 남기지 않는다. */
export function environment(browserVersion: string, headless: boolean) {
  return {
    date: new Date().toISOString(),
    commit: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root }).toString().trim(),
    browser: `Chromium ${browserVersion}${headless ? ' (headless)' : ' (headed)'}`,
    cpu: os.cpus()[0].model.trim(),
    logicalCores: os.cpus().length,
    memoryGB: Math.round(os.totalmem() / 1024 ** 3),
    os: `${os.version()} ${os.release()}`,
    node: process.version,
  };
}
