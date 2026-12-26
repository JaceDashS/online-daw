# Mixer

[trackActions.ts](../../../src/store/actions/trackActions.ts)의 `removeTrack`은 트랙 ID를 받아 해당 파트와 트랙을 삭제한다. 마지막 솔로가 사라지면 `updateTrack`으로 남은 트랙의 `mutedBySolo`만 해제한다. 이 변경 알림을 받은 재생 컨트롤러는 [트랙별 재생 여부](../../../src/core/audio/buildPlaybackEvents.ts)를 갱신한다.

[SyncManager.ts](../../../src/core/sync/SyncManager.ts)는 원격 삭제에도 같은 액션을 사용한다. 전체 프로젝트를 받을 때는 남은 트랙 ID에 맞춰 로컬 설정을 복원하고 마지막 솔로가 사라졌는지 확인한다. 음소거와 솔로 상태는 상대방에게 전송하지 않는다.

```mermaid
flowchart LR
    A[Remove solo track] --> B{Another solo remains}
    B -->|Yes| C[Keep automatic mute]
    B -->|No| D[Clear automatic mute only]
```

- Input: 솔로 트랙 A와 자동 음소거 트랙 B가 있는 게스트의 프로젝트
- Steps: 호스트가 A를 삭제한다.
- Result: 게스트의 B에서 자동 음소거가 해제되며 호스트로 음소거 변경을 보내지 않는다.

[Specification](../../specs/editor/40-mixer.md) · [Architecture](../../architecture/20-data-flow.md) · [Tests](../../testing/test-cases/editor/40-mixer.md#remove-solo-tracks)

## Level Meters

- Input: [audioLevelStore](../../../src/utils/audioLevelStore.ts)가 알리는 트랙 또는 마스터의 좌우 피크(dB), 파티타임의 가짜 레벨
- Output: 미터마다 캔버스 하나. `data-bars`에 지금 그려진 바 개수를 남긴다.
- Code: [LevelMeter.tsx](../../../src/components/Mixer/LevelMeter.tsx)(감쇠와 바 개수), [levelMeterBars.ts](../../../src/components/Mixer/levelMeterBars.ts)(임계값과 픽셀 위치), [levelMeterCanvas.ts](../../../src/components/Mixer/levelMeterCanvas.ts)(그리기)

레벨은 React 상태에 넣지 않는다. 구독 콜백이 감쇠를 계산하고, 바 개수가 바뀐 때만 캔버스의 달라진 바를 다시 칠한다. 이전에는 미터마다 `div` 20개의 배경색을 전환 효과와 함께 바꿨고, 50트랙에서 메인 스레드 비용의 대부분이 이 칠하기였다. 분석기 읽기는 작아서 그대로 두었고 화면 밖 채널도 계속 읽는다.

- 위치: 캔버스는 DOM 상자처럼 가장자리를 CSS px 정수로 맞춘 뒤 화면 배율을 곱한다. 배율이 정수가 아니면 CSS px와 장치 px가 함께 정수인 경계까지 캔버스를 넓혀 흐려지지 않게 한다.
- 색: CSS 변수를 테마마다 한 번 읽는다. `data-theme`가 바뀌면 다시 읽고 전부 그린다.
- 화면 밖: `.mixer`(`data-meter-viewport`)를 기준으로 `IntersectionObserver`가 좌우 120px 여유를 두고 판정한다. 그리기만 건너뛰고 감쇠 계산은 이어지므로 돌아올 때의 값은 계속 보이던 미터와 같다.
- 관찰자: 크기, 교차, 테마 관찰자를 모든 미터가 함께 쓰고 마지막 미터가 사라지면 끊는다.
- 배율: 위치를 계산할 때의 배율을 배치에 담아 그릴 때도 쓴다. 확대·축소나 다른 모니터로의 이동은 CSS 크기를 바꾸지 않을 수 있어, `matchMedia`의 해상도 감시 하나로 모든 미터를 다시 잰다.
- 스크롤: 배율이 정수가 아니면 믹서의 가로 스크롤이 멈춘 뒤(`scrollend`) 다시 재고, 위치가 달라진 캔버스만 바꾼다.
- 한계: 배율이 정수가 아닌 화면에서는 스크롤하는 동안, 또는 스크롤이 아닌 이유로 크기 변화 없이 미터 위치만 옮겨진 뒤에 가장자리가 약간 흐릴 수 있다. 잘린 모서리의 안티앨리어싱은 DOM 상자와 다를 수 있다.

```mermaid
flowchart LR
    A[audioLevelStore 30 Hz] --> B[Decay and bar count]
    B -->|Count changed| C{Meter in view}
    C -->|Yes| D[Repaint changed bars]
    C -->|No| E[Keep count until it returns]
```

Scenario:

- Input: 40트랙 프로젝트에서 화면 밖 39번 채널의 레벨이 바뀐다.
- Steps: 개수만 기억하고, 스크롤해 돌아오면 그린다.
- Result: 옛 값이 아니라 현재 레벨이 보인다.

[Specification](../../specs/editor/40-mixer.md#level-meters) · [Architecture](../../architecture/20-data-flow.md) · [Tests](../../testing/test-cases/editor/40-mixer.md#level-meter-fixed-levels)
