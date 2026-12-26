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

## Transport Position

[playbackTimeStore.ts](../../../src/utils/playbackTimeStore.ts)는 클럭이 돌 때만 Worker의 틱을 받는다. 멈춰 있을 때의 위치는 `setPlaybackTime`으로 메인 스레드만 정한다. Worker의 응답은 비동기라, 늦게 도착한 값을 받으면 저장소가 화면 상태와 어긋나고 다음 Play가 그 차이를 사용자 시킹으로 판단해 시작을 취소하기 때문이다.

[TransportControls.tsx](../../../src/components/Toolbar/TransportControls.tsx)는 일시정지할 때 저장소, 화면 상태, Worker(`pause { time }`)에 같은 위치를 쓴다. 정지(로컬, 협업 상대, 파티타임)는 저장소에 0을 바로 쓴다.

재생 준비 중의 시킹은 `PlaybackController`의 시작 요청을 취소하고 새 앵커를 돌려준다. 그래서 시작과 시킹은 같은 `runClockFrom`으로 앵커까지 남은 시간을 적용해 클럭을 돌린다. 저장소는 이 기준을 명령과 함께 바로 받으므로 Worker가 늦게 시작해도 오디오를 따른다([Worker Clock](../playback/30-worker-playback-clock.md#공유-시각과-명령-번호)).

- Input: 3초 지점에서 일시정지했고 Worker의 응답이 3.05초로 늦게 도착하는 상태
- Steps: 일시정지 effect가 3초를 저장소와 화면 상태에 쓴다. 늦은 응답은 무시한다. Play를 누른다.
- Result: 시킹 없이 3초에서 재생을 시작한다.

[Worker Clock](../playback/30-worker-playback-clock.md)
