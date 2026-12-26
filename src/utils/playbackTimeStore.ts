import { subscribePlaybackClock } from './playbackClock';
import { locateInLoop, type LoopSpan } from '../core/audio/playbackTimeline';

type PlaybackListener = (time: number) => void;

let sourceTime = 0;
let sourcePerf = 0;
let displayTime = 0;
let hasSource = false;
let isRunning = false;
const runningListeners = new Set<(running: boolean) => void>();
let driftThresholdMs = 20;
let driftLoggingEnabled = false;
let rafId: number | null = null;
let isSubscribed = false;
const listeners = new Set<PlaybackListener>();
let lastSourceUpdatePerf = 0;
let lastDriftLogAt = 0;
const DRIFT_LOG_THROTTLE_MS = 1000;

const MIN_SOURCE_UPDATE_INTERVAL_MS = 1;

let loop: LoopSpan | null = null;

/** Worker 틱 사이의 예측 위치가 반복 끝을 넘지 않도록 같은 구간을 알려 준다. */
export function setPlaybackLoop(value: LoopSpan | null): void {
  loop = value;
}

export function getPlaybackLoop(): LoopSpan | null {
  return loop;
}

/**
 * 고해상도 타임스탬프를 가져옵니다
 * 
 * @returns performance.now() 또는 Date.now() (fallback)
 */
function getPerfNow(): number {
  if (typeof performance !== 'undefined' && performance.now) {
    return performance.now();
  }
  return Date.now();
}

/**
 * 드리프트 보정 정보를 로깅합니다 (디버깅용)
 * 
 * @param params - 드리프트 보정 파라미터
 */
function maybeLogDrift(params: {
  nowPerf: number;
  predicted: number;
  prevDisplayTime: number;
  driftMs: number;
  absDrift: number;
  hardResetMs: number;
  correctionType: string;
}): void {
  if (!driftLoggingEnabled) {
    return;
  }
  if (params.correctionType === 'none') {
    return;
  }
  if (params.nowPerf - lastDriftLogAt < DRIFT_LOG_THROTTLE_MS) {
    return;
  }
  lastDriftLogAt = params.nowPerf;
  console.log('[playback] drift', {
    driftMs: Math.round(params.driftMs),
    absDriftMs: Math.round(params.absDrift),
    correctionType: params.correctionType,
    thresholdMs: driftThresholdMs,
    hardResetMs: Math.round(params.hardResetMs),
  });
}

function maybeLogSourceDrift(nowPerf: number, sourceTimeSeconds: number): void {
  if (!driftLoggingEnabled) {
    return;
  }
  const driftMs = (sourceTimeSeconds - displayTime) * 1000;
  const absDrift = Math.abs(driftMs);
  if (absDrift < driftThresholdMs) {
    return;
  }
  if (nowPerf - lastDriftLogAt < DRIFT_LOG_THROTTLE_MS) {
    return;
  }
  lastDriftLogAt = nowPerf;
  console.log('[playback] drift', {
    driftMs: Math.round(driftMs),
    absDriftMs: Math.round(absDrift),
    correctionType: 'source_update',
    thresholdMs: driftThresholdMs,
    hardResetMs: Math.round(Math.max(200, driftThresholdMs * 8)),
  });
}

/**
 * 표시할 재생 시간을 계산합니다
 * 소스 시간과 드리프트 보정을 고려하여 부드러운 시간 표시를 제공합니다
 * 
 * @param nowPerf - 현재 고해상도 타임스탬프
 * @returns 계산된 표시 시간 (초)
 */
function computeDisplayTime(nowPerf: number): number {
  if (!hasSource) {
    return displayTime;
  }
  if (!isRunning) {
    displayTime = sourceTime;
    return displayTime;
  }

  let predicted = sourceTime + (nowPerf - sourcePerf) / 1000;
  const activeLoop = loop && sourceTime < loop.end ? loop : null;
  if (activeLoop) {
    predicted = locateInLoop(activeLoop, predicted).time;
    // 반복 끝에서 되돌아간 것은 드리프트가 아니므로 서서히 따라가지 않는다.
    if (displayTime - predicted > (activeLoop.end - activeLoop.start) / 2) displayTime = predicted;
  }
  const driftMs = (predicted - displayTime) * 1000;
  const absDrift = Math.abs(driftMs);
  const hardResetMs = Math.max(200, driftThresholdMs * 8);
  const prevDisplayTime = displayTime;
  let correctionType = 'none';

  if (!Number.isFinite(displayTime) || absDrift >= hardResetMs) {
    displayTime = predicted;
    correctionType = 'hard_reset';
  } else if (absDrift <= driftThresholdMs) {
    displayTime += (driftMs / 1000) * 0.12;
    correctionType = 'smooth_small';
  } else if (absDrift <= driftThresholdMs * 4) {
    displayTime += (driftMs / 1000) * 0.35;
    correctionType = 'smooth_medium';
  } else {
    displayTime = predicted;
    correctionType = 'hard_jump';
  }

  maybeLogDrift({
    nowPerf,
    predicted,
    prevDisplayTime,
    driftMs,
    absDrift,
    hardResetMs,
    correctionType,
  });

  return displayTime;
}

/**
 * 모든 구독자에게 재생 시간 변경을 알립니다
 * 
 * @param time - 알릴 재생 시간 (초)
 */
function notify(time: number): void {
  for (const listener of listeners) {
    listener(time);
  }
}

/**
 * 애니메이션 프레임마다 호출되는 틱 함수
 * 표시 시간을 계산하고 구독자에게 알립니다
 * 
 * @param now - 현재 고해상도 타임스탬프
 */
function frameTick(now: number): void {
  rafId = null;
  if (!hasSource) return;
  const time = computeDisplayTime(now);
  notify(time);
  if (isRunning && listeners.size > 0) {
    scheduleFrame();
  }
}

/**
 * 다음 프레임 스케줄링을 요청합니다
 */
function scheduleFrame(): void {
  if (rafId !== null) return;
  if (typeof requestAnimationFrame === 'undefined') {
    frameTick(getPerfNow());
    return;
  }
  rafId = requestAnimationFrame(frameTick);
}

/**
 * 소스 재생 시간을 업데이트합니다
 * 
 * @param time - 새로운 소스 시간 (초)
 * @param isSeek - 사용자가 지정한 위치면 true. 클럭 틱과 달리 항상 적용합니다
 */
function updateSource(time: number, isSeek = false): void {
  const nowPerf = getPerfNow();
  const timeSinceLastUpdate = nowPerf - lastSourceUpdatePerf;

  if (!isSeek && timeSinceLastUpdate < MIN_SOURCE_UPDATE_INTERVAL_MS && hasSource) {
    if (time > sourceTime || (loop && sourceTime - time > (loop.end - loop.start) / 2)) {
      sourceTime = time;
      sourcePerf = nowPerf;
    }
    return;
  }

  if (hasSource) {
    maybeLogSourceDrift(nowPerf, time);
  }

  sourceTime = time;
  sourcePerf = nowPerf;
  lastSourceUpdatePerf = nowPerf;
  hasSource = true;

  if (!isRunning) {
    displayTime = sourceTime;
  }
}

/**
 * playbackClock 구독을 보장합니다
 * 최초 한 번만 구독하며, 이후에는 재구독하지 않습니다
 */
function ensureSubscribed(): void {
  if (isSubscribed) return;
  subscribePlaybackClock((time) => {
    // 멈춰 있을 때의 위치는 setPlaybackTime만 정한다. 늦게 도착한 Worker 보고를 받으면
    // 화면 상태와 어긋나, 다음 Play가 그 차이를 사용자 시킹으로 판단한다.
    if (!isRunning) return;
    updateSource(time);
    if (listeners.size === 0) return;
    scheduleFrame();
  });
  isSubscribed = true;
}

/**
 * 현재 재생 시간을 가져옵니다
 * 
 * @returns 현재 표시 시간 (초)
 */
export function getPlaybackTime(): number {
  return displayTime;
}

/**
 * 재생 시간 변경을 구독합니다
 * 
 * @param listener - 재생 시간 변경 시 호출될 콜백 함수
 * @returns 구독 해제 함수
 */
export function subscribePlaybackTime(listener: PlaybackListener): () => void {
  ensureSubscribed();
  listeners.add(listener);
  listener(displayTime);
  if (listeners.size > 0 && isRunning) {
    scheduleFrame();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };
}

/**
 * 재생 시간을 설정합니다
 * 
 * @param time - 설정할 재생 시간 (초)
 */
export function setPlaybackTime(time: number): void {
  if (!Number.isFinite(time)) return;
  updateSource(time, true);
  displayTime = time;
  if (listeners.size > 0) {
    if (isRunning) {
      scheduleFrame();
    } else {
      notify(displayTime);
    }
  }
}

/**
 * 재생 실행 상태를 설정합니다
 * 
 * @param running - 재생 중 여부
 */
export function setPlaybackRunning(running: boolean): void {
  if (isRunning === running) {
    return;
  }

  isRunning = running;
  for (const listener of runningListeners) {
    listener(isRunning);
  }

  if (hasSource) {
    displayTime = sourceTime;
    if (isRunning) {
      sourcePerf = getPerfNow();
    }
  }

  if (listeners.size > 0) {
    if (isRunning) {
      scheduleFrame();
    } else {
      notify(displayTime);
    }
  }
}

export function getPlaybackRunning(): boolean {
  return isRunning;
}

export function subscribePlaybackRunning(listener: (running: boolean) => void): () => void {
  runningListeners.add(listener);
  listener(isRunning);
  return () => {
    runningListeners.delete(listener);
  };
}

/**
 * 재생 드리프트 임계값을 설정합니다 (밀리초)
 * 
 * @param value - 새로운 임계값 (밀리초)
 */
export function setPlaybackDriftThresholdMs(value: number): void {
  if (!Number.isFinite(value)) return;
  driftThresholdMs = Math.max(0, Math.floor(value));
}

/**
 * 재생 드리프트 임계값을 가져옵니다 (밀리초)
 * 
 * @returns 현재 드리프트 임계값 (밀리초)
 */
export function getPlaybackDriftThresholdMs(): number {
  return driftThresholdMs;
}

export function setPlaybackDriftLoggingEnabled(enabled: boolean): void {
  driftLoggingEnabled = Boolean(enabled);
}

export function getPlaybackDriftLoggingEnabled(): boolean {
  return driftLoggingEnabled;
}
