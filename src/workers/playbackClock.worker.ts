import { locateInLoop, type LoopSpan } from '../core/audio/playbackTimeline';
import { toLocalTime, toSharedTime } from '../utils/sharedClock';

type PlaybackCommand =
  | { type: 'start'; time: number; delayMs?: number; loop?: LoopSpan | null; commandId: number; sentAt: number }
  | { type: 'pause'; time: number; commandId: number }
  | { type: 'stop'; time?: number; commandId: number }
  | { type: 'seek'; time: number; delayMs?: number; commandId: number; sentAt: number }
  | { type: 'setInterval'; intervalMs: number };

type PlaybackTick = { type: 'tick'; time: number; measuredAt: number; commandId: number };

const DEFAULT_INTERVAL_MS = 33;

let isPlaying = false;
let baseTime = 0;
let startPerf = 0;
let commandId = 0;
// 시작 위치가 구간 끝보다 앞일 때만 되돌아간다.
let loop: LoopSpan | null = null;
let intervalMs = DEFAULT_INTERVAL_MS;
let timer: ReturnType<typeof setInterval> | null = null;

self.onmessage = (event: MessageEvent<PlaybackCommand>) => {
  const message = event.data;
  if (!message) return;
  if (message.type !== 'setInterval') commandId = message.commandId;

  switch (message.type) {
    case 'start':
      baseTime = Number.isFinite(message.time) ? message.time : baseTime;
      startPerf = getStartPerf(message.sentAt, message.delayMs);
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
        startPerf = getStartPerf(message.sentAt, message.delayMs);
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

function getCurrentTime(now = performance.now()): number {
  if (!isPlaying) return baseTime;
  return locateInLoop(loop, baseTime + Math.max(0, now - startPerf) / 1000).time;
}

// 명령을 늦게 받아도 보낸 시각부터 센다. 음수 지연은 오디오가 이미 시작점을 지났다는 뜻이다.
function getStartPerf(sentAt: number, delayMs: number | undefined): number {
  return toLocalTime(sentAt) + (Number.isFinite(delayMs) ? delayMs! : 0);
}

function postTick(): void {
  const now = performance.now();
  // 시작 지연 중의 위치는 시작 시각의 값이므로, 받는 쪽이 그 전에는 진행시키지 않는다.
  const measuredAt = toSharedTime(isPlaying ? Math.max(now, startPerf) : now);
  const tick: PlaybackTick = { type: 'tick', time: getCurrentTime(now), measuredAt, commandId };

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
