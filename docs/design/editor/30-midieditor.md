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
