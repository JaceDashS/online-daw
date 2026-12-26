# Piano Preview

[PianoOctave.tsx](../../../src/components/MidiEditor/PianoOctave.tsx)는 처음 누른 음과 옥타브를 기준으로 해제 콜백을 한 번 호출한다. [MidiEditor.tsx](../../../src/components/MidiEditor/MidiEditor.tsx)의 `handlePianoKeyRelease`가 해당 MIDI 음에 `stopPreview`를 호출해 재생 중이거나 준비 중인 미리듣기를 종료한다.

```mermaid
flowchart LR
    A[Held key] --> B[Release original pitch] --> C[Stop preview]
```

- Input: C4 건반을 누른 상태
- Steps: 건반 밖으로 이동해 마우스를 놓는다.
- Result: C4 미리듣기가 끝난다.

[Specification](../../specs/editor/30-midieditor.md) · [Test cases](../../testing/test-cases/editor/30-midieditor.md) · [Architecture](../../architecture/20-data-flow.md)

## Group Note Edit

[noteActions.ts](../../../src/store/actions/noteActions.ts)의 `clampNoteGroupOffset`이 공통 이동량을 제한하고 `updateMultipleNotesInMidiPart`가 실행 취소 기록 `updateMultipleNotes` 하나와 `patch` 이벤트 하나를 남긴다. [useMidiEditorMouseUp.ts](../../../src/hooks/useMidiEditorMouseUp.ts)는 화면에 그리기 전에 드래그 오프셋을 같은 값으로 제한하므로 미리보기와 결과가 같다. 키보드 이동과 퀀타이즈는 [useMidiEditorKeyboardShortcuts.ts](../../../src/hooks/useMidiEditorKeyboardShortcuts.ts)에서 같은 액션을 사용한다. 퀀타이즈로 시작 위치가 파트 끝 이후가 되는 노트는 파트 안에 남긴다.

[replayNotes.ts](../../../src/store/history/replayNotes.ts)는 이웃한 인덱스를 구간 하나로 묶고 길이가 같은 구간은 제자리에 쓴다. 협업 메시지는 기존 `patch` 변경을 그대로 사용한다.

```mermaid
flowchart LR
    A[Offset] --> B[Clamp for group] --> C[One history entry] --> D[One patch event]
```

[Specification](../../specs/editor/30-midieditor.md#group-note-edit) · [Test cases](../../testing/test-cases/editor/30-midieditor.md#group-note-edit) · [Architecture](../../architecture/20-data-flow.md)

## Sustain Range Drag Limit

[useSustainPedal.ts](../../../src/hooks/useSustainPedal.ts)의 `moveSustainRange`가 미리보기와 결과에 같은 제한을 적용한다.

- Input — 범위, 이동 tick, 파트 길이
- Output — 길이가 같은 제한된 범위

[Specification](../../specs/editor/30-midieditor.md#sustain-range-drag-limit) · [Test cases](../../testing/test-cases/editor/30-midieditor.md#sustain-range-drag-limit) · [Architecture](../../architecture/20-data-flow.md)

## Unchanged Resize

[useNoteResize.ts](../../../src/hooks/useNoteResize.ts)는 시작 위치와 길이가 모두 처음 값이면 노트를 갱신하지 않는다.

- Input — 리사이즈 미리보기
- Output — 값이 달라진 경우에만 히스토리 하나

[Specification](../../specs/editor/30-midieditor.md#unchanged-resize) · [Test cases](../../testing/test-cases/editor/30-midieditor.md#unchanged-resize) · [Architecture](../../architecture/20-data-flow.md)

## Pointer Release

[MidiEditor](../../../src/components/MidiEditor/MidiEditor.tsx)는 그리기나 드래그 중에만 window의 mouseup과 blur를 구독한다. 피아노 롤 안의 mouseup은 기존 핸들러가 처리한다. 오버레이는 누르기와 놓기가 모두 오버레이에서 일어난 클릭에만 닫힌다. 어레인지의 파트와 로케이터 드래그도 blur를 놓기로 처리한다.

- Input: 진행 중인 그리기 또는 드래그, window mouseup 또는 blur
- Output: 확정된 음표

```mermaid
flowchart LR
    A[Drawing or dragging] --> B{Released inside roll?}
    B -- Yes --> C[Roll handler]
    B -- "No or blur" --> D[Window listener]
```

- Input: 음표 드래그
- Steps: 롤 밖에서 버튼을 놓는다.
- Result: 마지막 위치에 확정된다.

[Specification](../../specs/editor/30-midieditor.md#pointer-release) · [Tests](../../testing/test-cases/editor/30-midieditor.md#pointer-release) · [Architecture](../../architecture/20-data-flow.md)

## Horizontal Scroll

[PianoRoll](../../../src/components/MidiEditor/PianoRoll.tsx)은 가로 휠 뒤에 위치를 잠시 고정해 관성 스크롤을 막는다. [EditorFooter](../../../src/components/MidiEditor/EditorFooter.tsx)의 휠과 줌 변경은 MidiEditor의 `releaseMomentumBlock`으로 먼저 고정을 푼다. 차단이 끝나면 인라인 overflow를 비워 CSS 값으로 되돌린다.

- Input: 휠 이벤트
- Output: 피아노 롤의 가로 위치

- Input: 차단 중의 벨로시티 영역 휠
- Steps: 추적 값과 타이머를 지운 뒤 위치를 옮긴다.
- Result: 새 위치가 유지된다.

[Specification](../../specs/editor/30-midieditor.md#horizontal-scroll) · [Tests](../../testing/test-cases/editor/30-midieditor.md#horizontal-scroll) · [Architecture](../../architecture/20-data-flow.md)

## Lane Lookup

[MidiEditorCalculations.ts](../../../src/components/MidiEditor/MidiEditorCalculations.ts)의 `findLaneByPitch()`는 높은 음부터 담긴 레인 목록에서 음높이로 바로 레인을 찾는다. 노트 렌더링과 마우스 판정이 함께 쓴다.

- Input: 레인 목록, 음높이
- Output: 레인 또는 `undefined`
- Scenario: 음높이 127은 첫 번째 레인이고, 128은 `undefined`다.
- Tests: [Editor rendering test cases](../../testing/test-cases/editor/15-editor-rendering.md#lane-lookup-by-pitch)

## Note Press Zones

[MidiEditorCalculations.ts](../../../src/components/MidiEditor/MidiEditorCalculations.ts)의 `findResizeHandle()`을 [누르기](../../../src/hooks/useMidiEditorMouseDown.ts)와 [호버](../../../src/hooks/useMidiEditorMouseMove.ts)가 함께 쓴다. 안쪽 핸들이 바깥 핸들보다 먼저이므로 맞닿은 노트는 경계 양쪽에서 각자의 끝을 조절한다. 바깥 핸들은 좌표가 어느 노트 안에도 없을 때만 적용한다. [PianoRoll.tsx](../../../src/components/MidiEditor/PianoRoll.tsx)은 노트 바깥의 핸들에서도 `ew-resize` 커서를 보인다. 끌기, 마키 선택, 그리기 중에는 호버를 비운다. Split 모드와 Alt 누르기는 핸들을 판정하지 않는다.

- Input: 피아노 롤 좌표, 파트의 노트, 선택 인덱스, 노트 영역 계산 함수
- Output: 노트 인덱스와 `left` 또는 `right`, 핸들이 아니면 `null`

```mermaid
flowchart LR
    A[Point] --> B{Inner end of a candidate?}
    B -- Yes --> C[Resize]
    B -- No --> D{Within 4px outside and inside no note?}
    D -- Yes --> C
    D -- No --> E[Select, move or marquee]
```

- Input: 폭 40px인 두 노트가 맞닿은 상태
- Steps: 뒤 노트의 왼쪽 경계에서 1px 안쪽을 누른다.
- Result: 뒤 노트의 시작을 조절한다.

[Specification](../../specs/editor/30-midieditor.md#note-press-zones) · [Test cases](../../testing/test-cases/editor/30-midieditor.md#select-a-narrow-note) · [Architecture](../../architecture/20-data-flow.md)

## Velocity Drag

[MidiEditor](../../../src/components/MidiEditor/MidiEditor.tsx)가 누를 때의 값을 보관하고 `dragVelocities`로 이동량을 더해 미리보기를 만든다. 놓을 때 `updateMultipleNotesInMidiPart`를 한 번 부른다. 끄는 동안 상대가 바꾼 노트는 건너뛴다.

- Input: 잡은 막대의 노트, 선택, 세로 이동량
- Output: 노트 `patch` 하나
- Scenario: 선택한 두 노트 중 하나를 20 올리면 둘 다 20 올라간다.

[Specification](../../specs/editor/30-midieditor.md#velocity-drag) · [Test cases](../../testing/test-cases/editor/30-midieditor.md#velocity-drag) · [Architecture](../../architecture/20-data-flow.md)
