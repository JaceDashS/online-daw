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

## Part History

[history.ts](../../../src/store/history/history.ts)의 `canReplayPartAction`은 실행 방향에 따라 원본 파트와 대상 트랙의 존재 여부, 복원할 ID의 충돌 여부를 변경 전에 검사한다. 실패한 기록은 반대쪽 스택에 넣지 않는다.

```mermaid
flowchart LR
    A[Pop entry] --> B{All targets valid?}
    B -- Yes --> C[Apply entire edit]
    B -- No --> D[Skip entry and check remaining history]
```

[Specification](../../specs/editor/10-eventdisplay.md#part-history) · [Tests](../../testing/test-cases/editor/10-eventdisplay.md#part-history)

## Group Drag

[calculatePartDropPosition](../../../src/components/EventDisplay/EventDisplayCalculations.ts)은 스냅 적용 후 가장 이른 시작 틱만큼만 왼쪽 이동을 허용한다. 미리보기, 이동, 복제가 같은 이동량을 사용한다.

```mermaid
flowchart LR
    A[Snap anchor] --> B[Limit delta by earliest start] --> C[Apply one delta to all parts]
```

[Specification](../../specs/editor/10-eventdisplay.md#group-drag) · [Tests](../../testing/test-cases/editor/10-eventdisplay.md#group-drag)

## Shared Part Changes

[midiPartActions.ts](../../../src/store/midiPartActions.ts)의 `removeMultipleMidiParts`는 삭제한 파트마다 `notifyMidiPartChange`의 `remove`를 발행한다. `updateMidiPart`에 음표 배열을 넘기면 `update` 변경에 `notes`를 함께 담는다. 협업 동기화는 프로젝트 이벤트가 아니라 이 파트 이벤트만 전송한다.

```mermaid
flowchart LR
    A[Store action] --> B[Part event] --> C[SyncManager] --> D[Peers]
```

[Test cases](../../testing/test-cases/editor/10-eventdisplay.md#shared-part-changes)

## Modifier Chords

[useKeyboardShortcuts.ts](../../../src/hooks/useKeyboardShortcuts.ts), [useCursorModeKeyboard.ts](../../../src/hooks/useCursorModeKeyboard.ts), [useMidiEditorKeyboardShortcuts.ts](../../../src/hooks/useMidiEditorKeyboardShortcuts.ts)의 한 글자 분기는 `ctrlKey`, `metaKey`, `altKey`가 모두 거짓일 때만 실행한다.

[Specification](../../specs/editor/10-eventdisplay.md#modifier-chords) · [Test cases](../../testing/test-cases/editor/10-eventdisplay.md#modifier-chords)
