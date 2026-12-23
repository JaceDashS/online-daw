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
