# Clipboard Design

- Input: 선택한 파트 ID 또는 노트 인덱스, 붙여넣을 틱, 선택한 트랙
- Output: 새 파트 또는 노트와 새 선택. 저장 파일과 협업 프로토콜은 바뀌지 않는다.
- Code: [clipboardActions.ts](../../../src/store/actions/clipboardActions.ts), [usePartClipboard.ts](../../../src/hooks/usePartClipboard.ts), [useKeyboardShortcuts.ts](../../../src/hooks/useKeyboardShortcuts.ts), [useMidiEditorKeyboardShortcuts.ts](../../../src/hooks/useMidiEditorKeyboardShortcuts.ts), [revealInTimeline.ts](../../../src/utils/revealInTimeline.ts)
- Spec: [Clipboard](../../specs/editor/50-clipboard.md)
- Architecture: [Overview](../../architecture/10-overview.md)
- Scenarios: [Clipboard](../../testing/test-cases/editor/50-clipboard.md)

클립보드는 모듈 안의 깊은 복사본이다. 저장소는 기존의 묶음 액션을 쓰므로 히스토리 한 항목과 일반 협업 변경이 만들어진다. 편집기가 닫혀 있으면 전역 단축키가 파트를, 열려 있으면 에디터 단축키가 노트를 처리한다.

```mermaid
flowchart LR
    K[Shortcut or toolbar] --> C[clipboardActions]
    C --> B[Internal clipboard]
    C --> A[Batch store actions]
    A --> H[One history entry]
    A --> E[Project events]
    K --> R[Select and reveal]
```

오디오 조각은 파트 클립보드에 함께 담으며 파트와 조각의 변경은 `groupPartHistory`로 한 항목이 된다. 조각은 [Audio Tracks](../audio/90-audio-tracks.md)를 따른다.

복제는 파트의 노트 편집 기록도 복사하고 붙여넣기는 복사하지 않는다.

- Scenario: 긴 파트를 툴바로 복제하면 복사본이 파트 뒤에 생기고 타임라인이 그 위치로 스크롤된다.
