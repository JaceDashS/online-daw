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

## Release Outside Piano Roll

- Input — 오른쪽으로 끌기 시작한 노트
- Steps — [useMidiEditorMouseUp.ts](../../../src/hooks/useMidiEditorMouseUp.ts)는 드래그나 그리기 중에만 window `mouseup`을 구독한다. 대상이 피아노 롤 밖이면 마우스 업 처리를 실행하고, 안쪽은 기존 `onMouseUp`이 처리하므로 두 번 적용되지 않는다.
- Output — 확정된 노트와 초기화된 드래그 상태

[Specification](../../specs/editor/30-midieditor.md#release-outside-piano-roll) · [Test cases](../../testing/test-cases/editor/30-midieditor.md#release-outside-piano-roll) · [Architecture](../../architecture/20-data-flow.md)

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
