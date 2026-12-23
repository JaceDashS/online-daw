# Playback Lifecycle

[PlaybackController.ts](../../../src/core/audio/PlaybackController.ts)의 `start`와 `seek`는 재생 위치와 프로젝트를 받아 오디오 시계의 기준점을 설정한다. `resetSchedule`은 재생 위치 이상에서 시작하는 첫 이벤트를 이진 검색한다. 그 앞의 이벤트 중 종료 시각이 재생 위치보다 늦은 음만 별도로 예약한다. 이후 [일반 예약](../playback/70-lookahead-scheduling.md)은 찾은 인덱스부터 이어진다.

```mermaid
flowchart LR
    A[Reset schedule] --> B[Find first onset at or after position]
    B --> C[Resume earlier active notes once]
    C --> D[Schedule from the cursor]
```

[AudioEngine.ts](../../../src/core/audio/AudioEngine.ts)의 `scheduleNote`는 [resolveScheduledPlaybackWindow](../../../src/core/audio/playbackTimeline.ts)로 건너뛴 시간과 남은 길이를 계산한다. 샘플은 재생 속도에 맞는 위치에서 시작한다. 샘플을 뒤늦게 읽은 경우에도 실제로 재생할 시각까지 기존 여유 시간이 남아 있어야 예약한다.

실제로 소리가 나기 전 75ms의 준비 시간에는 재개할 음도 취소할 수 있다. 이때 편집하면 원래 시작 시각과 음표 속성이 같은 예약을 개수만큼 유지하고 사라진 음만 취소한다. 재생 중의 일반 편집은 이미 울리는 음을 다시 시작하지 않는다.

- Input: 0초에서 2초까지인 음과 1초의 재생 위치
- Steps: 원래 시작 시각과 길이를 유지해 예약하고 경과한 1초를 건너뛴다.
- Result: 재생 기준점부터 남은 1초가 출력된다.

## Track Disposal

`PlaybackController`는 트랙 삭제 시 `AudioEngine.disposeTrack`에 대상 ID를 전달하고 해당 트랙의 예약 기록을 제거한다. 프로젝트가 교체되면 정지 중에도 `retainTracks`에 남은 ID를 전달한다. 엔진은 사라진 트랙의 샘플 재시도를 취소하고 음원과 이펙트, 미터 연결 및 게이트를 정리한다. 디코딩된 공유 샘플과 다른 트랙의 예약은 그대로 둔다.

```mermaid
flowchart LR
  A[Removed track IDs] --> B[Cancel pending retries]
  B --> C[Stop owned voices]
  C --> D[Disconnect mixer nodes and release effects]
```

[Specification](../../specs/audio/40-playback-lifecycle.md) · [Architecture](../playback/15-playback-architecture.md) · [Tests](../../testing/test-cases/audio/40-playback-lifecycle.md)
