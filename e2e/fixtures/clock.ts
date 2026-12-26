import { expect, type Page } from '@playwright/test';

type ClockWindow = Window & {
  holdClockRepliesFrom: (command: string) => void;
  releaseClockReplies: (offsetSeconds: number) => void;
  heldClockReplies: () => number;
};

/**
 * 재생 클럭 Worker 응답의 도착 순서와 값을 테스트가 정할 수 있게 한다.
 * 지정한 명령을 보낸 순간부터 응답을 붙잡았다가, 풀 때 원하는 만큼 시각을 늦춰 전달한다.
 */
export async function controlClockReplies(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let armed: string | null = null;
    let holding = false;
    const held: Array<(offset: number) => void> = [];
    const win = window as unknown as ClockWindow;
    win.holdClockRepliesFrom = (command) => { armed = command; };
    win.releaseClockReplies = (offset) => {
      armed = null;
      holding = false;
      held.splice(0).forEach(deliver => deliver(offset));
    };
    win.heldClockReplies = () => held.length;

    window.Worker = class extends Worker {
      private handler: ((event: MessageEvent) => void) | null = null;
      private readonly isClock: boolean;

      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.isClock = String(url).includes('playbackClock');
        if (!this.isClock) return;
        this.addEventListener('message', (event) => {
          if (!holding) {
            this.handler?.(event);
            return;
          }
          held.push(offset => this.handler?.(new MessageEvent('message', {
            data: { ...event.data, time: event.data.time + offset },
          })));
        });
        Object.defineProperty(this, 'onmessage', {
          get: () => this.handler,
          set: (handler: (event: MessageEvent) => void) => { this.handler = handler; },
        });
      }

      override postMessage(message: unknown): void {
        if (this.isClock && (message as { type?: string }).type === armed) holding = true;
        super.postMessage(message);
      }
    };
  });
}

export const holdClockRepliesFrom = (page: Page, command: 'pause' | 'stop') =>
  page.evaluate(name => (window as unknown as ClockWindow).holdClockRepliesFrom(name), command);

export const releaseClockReplies = (page: Page, offsetSeconds = 0) =>
  page.evaluate(offset => (window as unknown as ClockWindow).releaseClockReplies(offset), offsetSeconds);

export const waitForHeldReply = (page: Page) =>
  expect.poll(() => page.evaluate(() => (window as unknown as ClockWindow).heldClockReplies())).toBeGreaterThan(0);

/** 다음 1초 동안 오디오 준비(`resume`)가 늦어지게 해 재생 준비 중인 상태를 만든다. */
export const delayAudioResume = (page: Page) => page.evaluate(() => {
  const context = AudioContext.prototype;
  const resume = context.resume;
  Object.defineProperty(context, 'state', { get: () => 'suspended', configurable: true });
  context.resume = () => new Promise<void>((done) => setTimeout(done, 1500));
  setTimeout(() => {
    delete (context as unknown as Record<string, unknown>).state;
    context.resume = resume;
  }, 1000);
});

export const positionText = (page: Page) => page.getByText(/^\d+:\d\d\.\d\d$/).first();
export const playButton = (page: Page) => page.getByRole('button', { name: 'Play', exact: true });
export const pauseButton = (page: Page) => page.getByRole('button', { name: 'Pause', exact: true });
export const stopButton = (page: Page) => page.getByRole('button', { name: 'Stop', exact: true });

export async function seconds(page: Page): Promise<number> {
  const [minutes, rest] = (await positionText(page).textContent())!.split(':');
  return Number(minutes) * 60 + Number(rest);
}

/** 재생 위치가 지금보다 앞으로 가는지 확인한다. 멈춰 있으면 실패한다. */
export async function expectAdvancing(page: Page): Promise<void> {
  const from = await seconds(page);
  await expect.poll(() => seconds(page), { timeout: 4_000 }).toBeGreaterThan(from + 0.5);
}

export async function clickRuler(page: Page, x: number): Promise<void> {
  await page.locator('[class*="rulerContent"]').first().click({ position: { x, y: 10 } });
}

export type ClockSample = { shown: number; expected: number; delivered: boolean };

type DelayWindow = Window & { clockSamples: ClockSample[] };

/**
 * 클럭 Worker에 보내는 첫 `start` 명령을 늦게 전달해, Worker가 늦게 시작하는 느린 기기를 흉내 낸다.
 * 매 프레임의 표시 위치와, 명령을 보낸 순간의 오디오 시계로 정한 위치를 함께 기록한다.
 */
export async function delayFirstClockStart(page: Page, delayMs: number): Promise<void> {
  await page.addInitScript((delay) => {
    const win = window as unknown as DelayWindow;
    win.clockSamples = [];
    let audio: AudioContext | null = null;
    window.AudioContext = new Proxy(window.AudioContext, {
      construct(target, args: [AudioContextOptions?]) {
        audio = new target(...args);
        return audio;
      },
    });
    let anchor: { audioTime: number; time: number } | null = null;
    let delivered = false;
    const sample = () => {
      const text = Array.from(document.querySelectorAll('span'), span => span.textContent ?? '')
        .find(value => /^-?\d+:-?\d/.test(value));
      if (anchor && audio && text) {
        const [minutes, rest] = text.split(':');
        win.clockSamples.push({
          // 표시 형식을 벗어난 음수 시각도 검사에 걸리도록 남긴다.
          shown: text.includes('-') ? -1 : Number(minutes) * 60 + Number(rest),
          expected: anchor.time + Math.max(0, audio.currentTime - anchor.audioTime),
          delivered,
        });
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);

    window.Worker = class extends Worker {
      private readonly isClock: boolean;
      private queue: unknown[] | null = null;

      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.isClock = String(url).includes('playbackClock');
      }

      override postMessage(message: unknown): void {
        const command = message as { type?: string; time: number; delayMs: number };
        if (this.isClock && !anchor && command.type === 'start' && audio) {
          anchor = { audioTime: audio.currentTime + command.delayMs / 1000, time: command.time };
          this.queue = [];
          setTimeout(() => {
            this.queue!.forEach(queued => super.postMessage(queued));
            this.queue = null;
            delivered = true;
          }, delay);
        }
        // 뒤이은 명령도 순서를 지켜 함께 늦어진다.
        if (this.queue) this.queue.push(message);
        else super.postMessage(message);
      }
    };
  }, delayMs);
}

export const clockSamples = (page: Page) =>
  page.evaluate(() => (window as unknown as DelayWindow).clockSamples);
