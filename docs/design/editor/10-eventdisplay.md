# Part Cloning

[midiPartActions.ts](../../../src/store/midiPartActions.ts)의 `cloneMidiPart`와 `cloneMultipleMidiParts`는 원본의 각 음표와 컨트롤 변경을 별도 객체로 복사하고 새 파트 ID 또는 ID 목록을 반환한다.

[noteHistory.ts](../../../src/store/history/noteHistory.ts)의 `cloneHistory`는 원본 편집 기록을 한 번 깊은 복사한다. 실행 취소와 다시 실행 목록 모두에 `forTargetPart`를 적용해 각 항목의 `partId`만 새 파트 ID로 바꾼다.

```mermaid
flowchart LR
    A[Source part] --> B[Copy notes and history] --> C[Independent part]
```

- Input: 채널 9, 릴리스 벨로시티 37인 음표가 있는 파트
- Steps: 파트를 복제하고 실행 취소 후 다시 실행한다.
- Result: 복사본의 채널은 9, 릴리스 벨로시티는 37이다.

[Specification](../../specs/editor/10-eventdisplay.md) · [Test cases](../../testing/test-cases/editor/10-eventdisplay.md) · [Architecture](../../architecture/20-data-flow.md)

