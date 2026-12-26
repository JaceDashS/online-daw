# Undo History Design

- Input: 사용자 화면의 트랙, 템포, 박자, 믹서, 이펙트 편집
- Output: 파트 히스토리와 같은 스택의 `edit` 항목
- Code: [userEdits.ts](../../../src/store/actions/userEdits.ts), [partHistory.ts](../../../src/store/history/partHistory.ts), [SyncManager.ts](../../../src/core/sync/SyncManager.ts)
- Spec: [Undo History](../../specs/app/95-undo-history.md)
- Architecture: [Data Flow](../../architecture/20-data-flow.md)
- Scenarios: [Undo History](../../testing/test-cases/app/95-undo-history.md)

화면은 저장소 액션을 바로 부르지 않고 `userEdits`를 거친다. 원격 변경과 자동 변경은 원래 액션을 쓰므로 기록되지 않는다. 같은 값을 바꾸는 직전 항목은 포인터를 누르고 있거나 1초 안에 이어지면 합친다.

```mermaid
flowchart LR
    U[User control] --> E[userEdits]
    E --> A[Store actions]
    E --> H[Shared history stack]
    R[Remote or automatic change] --> A
    A --> S[Project events and sync]
```

## Track Restore

협업 상대는 삭제한 트랙 ID를 다시 받지 않으므로 새 ID로 만들고, 남은 기록의 옛 ID를 모두 바꾼다. 게스트는 마지막 자리가 아닌 `track-add`에 `trackOrder`를 실어 호스트가 자리를 찾게 한다. 계약은 [Collaboration Protocol](../../specs/collaboration/12-protocol.md)에 있다.

- Scenario: 첫 트랙을 삭제하고 되돌리기를 두 번 반복해도 앞선 파트 편집의 되돌리기가 새 ID의 트랙에 적용된다.
