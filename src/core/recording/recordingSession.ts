/**
 * 녹음 버튼의 상태. 무엇을 녹음하는지는 `RecordingSource` 뒤에 둡니다.
 */

/** 지금은 MIDI 노트이고, 뒤에 마이크 소리가 같은 모양으로 들어옵니다. */
export interface RecordingSource {
  /** 녹음할 수 없으면 사용자에게 보일 이유 */
  unavailableReason(): string | null;
  /** 트랜스포트의 `startTime`(곡의 초)부터 담기 시작합니다. */
  begin(trackId: string, startTime: number): void;
  /** 담은 것을 프로젝트에 넣고 끝냅니다. */
  finish(): void;
  /** 담은 것을 버립니다. */
  discard(): void;
}

/** `starting`은 트랜스포트가 준비되기를 기다리는 동안입니다. */
export type RecordingState = 'idle' | 'starting' | 'countIn' | 'recording';

export class RecordingSession {
  private source: RecordingSource;
  private state: RecordingState = 'idle';
  private recordingTrackId: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();

  constructor(source: RecordingSource) {
    this.source = source;
  }

  getState = (): RecordingState => this.state;
  /** 녹음 중인 트랙. 녹음하지 않으면 null */
  getTrackId = (): string | null => this.recordingTrackId;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  unavailableReason(): string | null {
    return this.source.unavailableReason();
  }

  arm(trackId: string): void {
    if (this.state !== 'idle') return;
    this.recordingTrackId = trackId;
    this.set('starting');
  }

  /** 트랜스포트의 위치가 정해졌습니다. `countInSeconds`가 있으면 그동안 예비 박입니다. */
  begin(startTime: number, countInSeconds = 0): void {
    if (this.state !== 'starting') return;
    this.source.begin(this.recordingTrackId!, startTime);
    if (countInSeconds > 0) {
      this.set('countIn');
      this.timer = setTimeout(() => this.set('recording'), countInSeconds * 1000);
    } else this.set('recording');
  }

  stop(): void {
    this.end(() => this.source.finish());
  }

  discard(): void {
    this.end(() => this.source.discard());
  }

  private end(close: () => void): void {
    if (this.state === 'idle') return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const begun = this.state !== 'starting';
    // 저장이 내는 이벤트가 다시 끝내지 않도록 상태를 먼저 바꾼다.
    this.state = 'idle';
    this.recordingTrackId = null;
    if (begun) close();
    for (const listener of this.listeners) listener();
  }

  private set(state: RecordingState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
