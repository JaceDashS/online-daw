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

## Time Signature Change

[projectActions.ts](../../../src/store/projectActions.ts)의 `applyTimeSignatureChange`가 파트 레벨 히스토리 `timeSignature` 하나로 변경, 실행 취소, 다시 실행을 처리한다. 남아 있는 노트 히스토리도 같은 규칙으로 옮긴다. 변환 전 값을 기억하므로 반올림 손실 없이 되돌리고, 변경 뒤에 새로 만든 값은 역비율로 바꾼다. 파트마다 `update` 이벤트 하나를 보낸 뒤 `timeSignature` 이벤트를 보내므로 이벤트 수는 노트 수와 무관하다.

- Input — 새 박자
- Output — 옮겨진 파트, 노트, 컨트롤 변경, 노트 히스토리
- Scenario — 3/4에서 101틱 페달은 76틱이 되고 실행 취소하면 101틱이 된다.

```mermaid
flowchart LR
    A[Signature] --> B[Scale each part and note history] --> C[One update per part] --> D[Signature event]
```

[Specification](../../specs/editor/10-eventdisplay.md#time-signature-change) · [Test cases](../../testing/test-cases/editor/10-eventdisplay.md#time-signature-change) · [Architecture](../../architecture/20-data-flow.md)

## Split Edges and Held Pedal

[midiPartActions.ts](../../../src/store/midiPartActions.ts)의 `splitMidiPart`는 반올림한 분할 tick을 다시 검사하고 채널별 마지막 CC64 값을 이어 준다.

- Input — 파트 ID와 마디 위치
- Output — 두 파트의 ID 또는 `null`
- Scenario — 1920틱 파트를 0.0001마디에서 분할하면 0틱이 되므로 `null`이다.

[Specification](../../specs/editor/10-eventdisplay.md#split-edges-and-held-pedal) · [Test cases](../../testing/test-cases/editor/10-eventdisplay.md#split-edges-and-held-pedal) · [Architecture](../../architecture/20-data-flow.md)

## Arrangement Grid

[createArrangementGrid](../../../src/components/EventDisplay/arrangementGrid.ts)는 [파트 시간 매퍼](../../../src/domain/timing/partTimeMapper.ts)를 사용해 마디, 박, 초를 서로 변환한다. [useArrangementTiming](../../../src/hooks/useArrangementTiming.ts)은 템포, 박자, PPQN, 마지막 파트 끝 틱이 바뀔 때만 다시 계산한다. 어레인지 룰러는 1000px 단위의 보이는 범위 주변만 그리고, 눈금 요소를 메모이제이션한다.

- Input: 템포 맵, 박자, PPQN, 파트 목록, 줌
- Output: 눈금 위치, 스냅 시각, 타임라인 너비

```mermaid
flowchart LR
    A[Tempo map and parts] --> B[Arrangement grid] --> C[Ruler and part snapping]
    A --> D[Timeline width]
```

- Input: 120 BPM에서 1920틱 길이의 파트가 768000틱에 있는 곡
- Steps: 마지막 파트 끝에 16마디를 더해 너비를 구한다.
- Result: 가로 스크롤로 파트까지 이동할 수 있다.

[Specification](../../specs/editor/10-eventdisplay.md#arrangement-grid) · [Tests](../../testing/test-cases/editor/10-eventdisplay.md#arrangement-grid) · [Architecture](../../architecture/20-data-flow.md)

## Stale Selection

[usePruneStaleSelection](../../../src/hooks/usePruneStaleSelection.ts)은 프로젝트 변경 때마다 선택한 트랙, 파트, 편집 중인 파트, 호버한 파트가 남아 있는지 확인하고 사라진 것만 해제한다.

- Input: 프로젝트 변경 이벤트와 현재 선택
- Output: 존재하는 대상만 남은 선택

- Input: 선택한 트랙의 삭제 이벤트
- Steps: 트랙과 파트의 존재 여부를 확인한다.
- Result: 해당 선택이 비워진다.

[Specification](../../specs/editor/10-eventdisplay.md#stale-selection) · [Tests](../../testing/test-cases/editor/10-eventdisplay.md#stale-selection) · [Architecture](../../architecture/20-data-flow.md)

## Clip Preview

[ClipNotes](../../../src/components/EventDisplay/ClipNotes.tsx)는 클립의 노트 미리보기를 메모이제이션한다. 노트 배열은 제자리에서 수정되므로 [summarizeClipNotes](../../../src/components/EventDisplay/clipThumbnail.ts)의 내용 서명을 함께 비교하고, 화면 범위는 16박 단위로 넓혀 스크롤마다 다시 그리지 않는다.

- Input: 파트의 노트, 파트 위치와 길이, 보이는 시간 범위
- Output: 클립 안의 노트 막대

- Input: 200개 클립의 프로젝트에서 가로 스크롤
- Steps: 내용과 보이는 틱 범위가 같은 클립은 이전 결과를 쓴다.
- Result: 범위가 바뀐 클립만 다시 그린다.

[Specification](../../specs/editor/10-eventdisplay.md#arrangement-grid) · [Tests](../../testing/test-cases/editor/10-eventdisplay.md#clip-preview)

## Vertical Scroll

[timelineScrollStore](../../../src/store/timelineScrollStore.ts)는 어레인지의 세로 스크롤 위치를 전역 UI reducer 밖에 둔다. 트랙 목록만 구독하므로 스크롤이 앱 전체를 다시 렌더링하지 않는다.

- Input: EventDisplay의 세로 스크롤 위치
- Output: 같은 위치로 이동한 트랙 목록

- Input: 아래로 60px 스크롤
- Steps: store에 위치를 기록하고 트랙 목록이 읽는다.
- Result: 트랙 헤더와 클립이 함께 움직인다.

[Specification](../../specs/editor/10-eventdisplay.md) · [Tests](../../testing/test-cases/editor/10-eventdisplay.md#vertical-scroll)
