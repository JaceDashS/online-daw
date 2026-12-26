# Loop Playback

- Input: 곡 범위, 반복 켜짐 상태, 재생 위치
- Output: 회차마다 반복되는 음과 메트로놈 예약, 범위 안에서 도는 플레이 헤드
- Code: [PlaybackController.ts](../../../src/core/audio/PlaybackController.ts), [playbackTimeline.ts](../../../src/core/audio/playbackTimeline.ts)의 `locateInLoop`, [AudioEngine.ts](../../../src/core/audio/AudioEngine.ts)의 `releaseAt`, [TransportControls.tsx](../../../src/components/Toolbar/TransportControls.tsx), [playbackTimeStore.ts](../../../src/utils/playbackTimeStore.ts), [playbackClock.worker.ts](../../../src/workers/playbackClock.worker.ts), [MeasureRuler.tsx](../../../src/components/EventDisplay/MeasureRuler.tsx), [loopActions.ts](../../../src/store/loopActions.ts)

## Unrolled Time

오디오 앵커는 반복해도 옮기지 않는다. 앵커에서 흐른 시간을 접지 않고 센 값을 (회차, 곡 위치)로 나눈다. 회차 k의 앵커는 오디오 시각에 `k × 구간 길이`를 곱해 더한 것이라 회차가 쌓여도 오차가 늘지 않는다. 범위의 초 값은 재생 이벤트와 같은 템포맵 변환으로 구하므로 경계의 음이 정확히 나뉜다.

스케줄러의 커서는 `{ pass, time }`이다. lookahead 윈도우는 회차별 구간으로 나눠 예약하며, 구간이 lookahead보다 짧으면 한 윈도우가 여러 회차를 덮는다. 타이머가 늦어 통째로 지나간 회차는 건너뛴다.

```mermaid
flowchart LR
    A[Audio anchor] --> B[Unrolled time]
    B --> C[Pass and song position]
    C --> D[Schedule segments per pass]
    C --> E[Playhead]
```

## Live Changes

반복 켜기와 끄기, 범위 이동, 템포와 박자 변경은 들리는 위치와 예약해 둔 길이를 유지한 채 앵커와 커서를 다시 잡는다. 템포나 박자가 바뀌면 이전 타이밍의 마디 위치를 새 타이밍의 초로 옮긴다. 이미 예약한 미래의 음은 [편집 반영](../playback/70-lookahead-scheduling.md#live-edits)과 같은 방식으로 대조해 남기거나 취소한다. 울리고 있는 트랙 음은 새 범위 끝에서 `releaseAt`으로 줄인다. 미리듣기와 메트로놈은 건드리지 않는다.

## Display Clock

`TransportControls`는 컨트롤러가 알리는 앵커로 Worker 클럭과 저장소를 다시 맞춘다. 두 곳 모두 같은 `locateInLoop`로 접는다. 저장소는 되돌아갈 때 보간 없이 바로 옮기고, 룰러의 플레이 헤드도 뒤로 가는 구간을 훑지 않는다.

- Input: 0.25초 범위와 0.75초 lookahead
- Steps: 재생을 시작한다.
- Result: 한 윈도우가 여러 회차를 예약하고 200회차 동안 0.25초 간격이 유지된다.

[Specification](../../specs/audio/60-loop-playback.md) · [Architecture](../playback/15-playback-architecture.md) · [Test cases](../../testing/test-cases/audio/60-loop-playback.md)
