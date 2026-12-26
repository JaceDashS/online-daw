import { locateInLoop, type LoopSpan } from '../core/audio/playbackTimeline';

type PlaybackCommand =
  | { type: 'start'; time: number; delayMs?: number; loop?: LoopSpan | null }
  | { type: 'pause'; time: number }
  | { type: 'stop'; time?: number }
  | { type: 'seek'; time: number; delayMs?: number }
  | { type: 'setInterval'; intervalMs: number };

type PlaybackTick = { type: 'tick'; time: number };

const DEFAULT_INTERVAL_MS = 33;

let isPlaying = false;
let baseTime = 0;
let startPerf = 0;
// 시작 위치가 구간 끝보다 앞일 때만 되돌아간다.
let loop: LoopSpan | null = null;
let intervalMs = DEFAULT_INTERVAL_MS;
let timer: ReturnType<typeof setInterval> | null = null;

self.onmessage = (event: MessageEvent<PlaybackCommand>) => {
  const message = event.data;
  if (!message) return;

  switch (message.type) {
    case 'start':
      baseTime = Number.isFinite(message.time) ? message.time : baseTime;
      startPerf = performance.now() + getDelayMs(message.delayMs);
      loop = message.loop && baseTime < message.loop.end ? message.loop : null;
      isPlaying = true;
      startTimer();
      postTick();
      break;
    case 'pause':
      baseTime = Number.isFinite(message.time) ? message.time : getCurrentTime();
      isPlaying = false;
      stopTimer();
      postTick();
      break;
    case 'stop':
      isPlaying = false;
      baseTime = Number.isFinite(message.time) ? message.time! : 0;
      stopTimer();
      postTick();
      break;
    case 'seek':
      baseTime = Number.isFinite(message.time) ? message.time : baseTime;
      if (isPlaying) {
        startPerf = performance.now() + getDelayMs(message.delayMs);
      }
      postTick();
      break;
    case 'setInterval':
      intervalMs = Number.isFinite(message.intervalMs) ? Math.max(1, Math.floor(message.intervalMs)) : DEFAULT_INTERVAL_MS;
      if (isPlaying) {
        restartTimer();
      }
      break;
    default:
      break;
  }
};

function getCurrentTime(): number {
  if (!isPlaying) return baseTime;
  return locateInLoop(loop, baseTime + Math.max(0, performance.now() - startPerf) / 1000).time;
}

function getDelayMs(delayMs: number | undefined): number {
  return Number.isFinite(delayMs) ? Math.max(0, delayMs ?? 0) : 0;
}

function postTick(): void {
  const calculatedTime = getCurrentTime();
  const tick: PlaybackTick = { type: 'tick', time: calculatedTime };

  self.postMessage(tick);
}

function startTimer(): void {
  if (timer !== null) return;
  timer = setInterval(postTick, intervalMs);
}

function stopTimer(): void {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}

function restartTimer(): void {
  stopTimer();
  startTimer();
}
