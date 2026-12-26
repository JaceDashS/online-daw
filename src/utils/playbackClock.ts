import type { LoopSpan } from '../core/audio/playbackTimeline';

/**
 * 재생 클럭 명령 타입
 */
type PlaybackCommand =
  | { type: 'start'; time: number; delayMs?: number; loop?: LoopSpan | null }
  | { type: 'pause'; time: number }
  | { type: 'stop'; time?: number }
  | { type: 'seek'; time: number; delayMs?: number }
  | { type: 'setInterval'; intervalMs: number };

/**
 * 재생 클럭 틱 메시지 타입
 */
type PlaybackTick = { type: 'tick'; time: number };

/**
 * 재생 시간 변경 리스너 콜백 함수 타입
 */
type PlaybackListener = (time: number) => void;

let worker: Worker | null = null;
let workerFailed = false;
let intervalMsSetting: number | null = null;
const listeners = new Set<PlaybackListener>();

/**
 * Worker 인스턴스를 생성하고 반환합니다
 * 
 * @returns Worker 인스턴스 또는 null (생성 실패 시)
 */
function ensureWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') {
    return null;
  }

  if (!worker) {
    try {
      worker = new Worker(new URL('../workers/playbackClock.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<PlaybackTick>) => {
        if (event.data?.type !== 'tick') return;
        const receivedTime = event.data.time;
        
        for (const listener of listeners) {
          listener(receivedTime);
        }
      };
      worker.onerror = () => {
        workerFailed = true;
        worker = null;
      };
      // 정리 뒤에 다시 만든 Worker에도 설정한 틱 간격을 적용한다.
      if (intervalMsSetting !== null) {
        worker.postMessage({ type: 'setInterval', intervalMs: intervalMsSetting } satisfies PlaybackCommand);
      }
    } catch {
      workerFailed = true;
      worker = null;
      return null;
    }
  }

  return worker;
}

/**
 * Worker에 명령을 전송합니다
 * 
 * @param command - 전송할 명령
 */
function postCommand(command: PlaybackCommand): void {
  const activeWorker = ensureWorker();
  if (!activeWorker) return;
  try {
    activeWorker.postMessage(command);
  } catch {
    workerFailed = true;
    worker = null;
  }
}

/**
 * 재생 클럭 업데이트를 구독합니다
 * 
 * @param listener - 재생 시간 변경 시 호출될 콜백 함수
 * @returns 구독 해제 함수
 */
export function subscribePlaybackClock(listener: PlaybackListener): () => void {
  listeners.add(listener);
  ensureWorker();
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 재생 클럭을 시작합니다
 * 
 * @param time - 시작할 재생 시간 (초)
 * @param delaySeconds - 클록 진행을 늦출 시간 (초)
 * @param loop - 반복 구간. 시작 위치가 구간 끝보다 앞이면 끝에서 되돌아갑니다
 */
export function startPlaybackClock(time: number, delaySeconds = 0, loop: LoopSpan | null = null): void {
  const delayMs = Number.isFinite(delaySeconds) ? Math.max(0, delaySeconds * 1000) : 0;
  postCommand({ type: 'start', time, delayMs, loop });
}

/**
 * 재생 클럭을 일시 정지합니다
 *
 * @param time - 일시정지한 재생 위치 (초). Worker도 이 위치에 멈춥니다
 */
export function pausePlaybackClock(time: number): void {
  postCommand({ type: 'pause', time });
}

/**
 * 재생 클럭을 중지합니다
 * 
 * @param time - 중지할 재생 시간 (초, 기본값: 0)
 */
export function stopPlaybackClock(time = 0): void {
  postCommand({ type: 'stop', time });
}

/**
 * 재생 클럭의 위치를 이동합니다 (시킹)
 * 
 * @param time - 이동할 재생 시간 (초)
 * @param delaySeconds - 이동 후 클록 진행을 늦출 시간 (초)
 */
export function seekPlaybackClock(time: number, delaySeconds = 0): void {
  const delayMs = Number.isFinite(delaySeconds) ? Math.max(0, delaySeconds * 1000) : 0;
  postCommand({ type: 'seek', time, delayMs });
}

/**
 * 재생 클럭의 틱 간격을 설정합니다
 * 
 * @param intervalMs - 틱 간격 (밀리초)
 */
export function setPlaybackClockInterval(intervalMs: number): void {
  intervalMsSetting = intervalMs;
  postCommand({ type: 'setInterval', intervalMs });
}

/**
 * playbackClock Worker를 종료하고 리소스를 정리합니다.
 * 
 * @remarks
 * - Worker 인스턴스를 종료합니다 (`worker.terminate()`)
 * - 구독은 유지합니다. 다음 명령에서 만드는 새 Worker의 틱도 기존 구독자에게 전달됩니다
 * - 페이지 전환 또는 앱 종료 시 호출해야 합니다
 */
export function terminatePlaybackClockWorker(): void {
  if (worker) {
    try {
      worker.terminate();
    } catch (error) {
      console.warn('[playbackClock] Error terminating worker:', error);
    }
    worker = null;
  }
  
  // 실패 플래그 리셋 (다음에 다시 생성 가능하도록)
  workerFailed = false;
}
