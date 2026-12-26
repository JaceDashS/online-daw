# MIDI 에디터 케이스 테스트

## Piano Preview Release

- Input: MIDI 에디터에서 누른 흰 건반 또는 검은 건반
- Steps: 같은 건반, 다른 건반 또는 건반 밖에서 마우스를 놓는다. 별도 시도에서는 누른 상태로 창의 포커스를 잃거나 에디터를 닫는다.
- Result: 처음 누른 음의 미리듣기를 한 번만 종료한다. [샘플 디코딩이 늦어져도](../audio/40-playback-lifecycle.md#preview-released-before-its-sample-is-decoded) 새로 소리가 나지 않는다.
- Design: [Piano preview](../../../design/editor/30-midieditor.md)
- Test: [e2e/sequencer.spec.ts](../../../../e2e/sequencer.spec.ts) — releases the original piano preview on key, outside, blur and editor close

**Document Version**: 1.0  
**Software Version**: 0.1.0  
**Last Updated**: 2026-08-29

---

## 범위
- Split/Merge 모드 단축키 동작
- Split/Merge 실행 및 Undo/Redo
- 모드 전환 규칙

## 환경
- 브라우저: Chromium 계열, Firefox
- OS: Windows
- 앱: Vite 개발 서버

## 테스트 데이터
- MIDI 파트가 있는 프로젝트
- MIDI 에디터가 열려 있는 상태

## 테스트 케이스

### ME-001 Split 모드 해제 (3 -> 1)
사전조건: MIDI 에디터가 열려 있음
절차:
1. 3 키를 눌러 Split 모드를 켠다
2. 1 키를 눌러 모드를 종료한다
기대결과:
- Split 모드가 해제된다

### ME-002 Merge 모드 해제 (4 -> 1)
사전조건: MIDI 에디터가 열려 있음
절차:
1. 4 키를 눌러 Merge 모드를 켠다
2. 1 키를 눌러 모드를 종료한다
기대결과:
- Merge 모드가 해제된다

### ME-003 Split -> Merge 전환 (3 -> 4)
사전조건: MIDI 에디터가 열려 있음
절차:
1. 3 키를 눌러 Split 모드를 켠다
2. 4 키를 눌러 Merge 모드를 켠다
기대결과:
- Split 모드는 해제되고 Merge 모드가 활성화된다

### ME-004 Merge -> Split 전환 (4 -> 3)
사전조건: MIDI 에디터가 열려 있음
절차:
1. 4 키를 눌러 Merge 모드를 켠다
2. 3 키를 눌러 Split 모드를 켠다
기대결과:
- Merge 모드는 해제되고 Split 모드가 활성화된다

### ME-007 영구 Split 상태에서 Merge로 전환 (마우스 이동 중 3 -> 4)
사전조건: MIDI 에디터가 열려 있고 MIDI 파트 위에서 마우스를 이동할 수 있음
절차:
1. 3 키를 눌러 영구 Split 모드를 켠다
2. 마우스를 파트 위에서 움직여 스플릿 프리뷰가 보이는지 확인한다
3. 마우스를 움직이는 상태에서 4 키를 눌러 Merge 모드로 전환한다
기대결과:
- Split 모드는 해제되고 Merge 모드가 활성화된다

### ME-008 영구 Merge 상태에서 Split로 전환 (마우스 이동 중 4 -> 3)
사전조건: MIDI 에디터가 열려 있고 MIDI 파트 위에서 마우스를 이동할 수 있음
절차:
1. 4 키를 눌러 영구 Merge 모드를 켠다
2. 마우스를 파트 위에서 움직여 머지 모드가 유지되는지 확인한다
3. 마우스를 움직이는 상태에서 3 키를 눌러 Split 모드로 전환한다
기대결과:
- Merge 모드는 해제되고 Split 모드가 활성화된다

### ME-005 Split 실행 후 Undo/Redo
사전조건: MIDI 에디터에 분할 가능한 노트가 존재
절차:
1. Split을 실행한다
2. Ctrl+Z 또는 Cmd+Z로 Undo 한다
3. Ctrl+Y 또는 Ctrl+Shift+Z로 Redo 한다
기대결과:
- Undo로 분할이 되돌아온다
- Redo로 분할이 다시 적용된다

### ME-006 Merge 실행 후 Undo/Redo
사전조건: MIDI 에디터에 병합 가능한 노트가 존재
절차:
1. Merge를 실행한다
2. Ctrl+Z 또는 Cmd+Z로 Undo 한다
3. Ctrl+Y 또는 Ctrl+Shift+Z로 Redo 한다
기대결과:
- Undo로 병합이 되돌아온다
- Redo로 병합이 다시 적용된다

### ME-009 Quantize 상태에서 Split 미리보기/절단 위치 스냅
사전조건: Quantize가 활성화되어 있고 Split 모드를 사용할 수 있는 상태
절차:
1. Quantize를 활성화한다
2. Split 모드를 활성화한다
3. MIDI 에디터에서 노트 위로 마우스를 이동한다
4. 여러 위치에서 Split 미리보기 라인을 확인한다
5. Split을 실행한다
기대결과:
- Split 미리보기와 실제 절단 위치가 Quantize 그리드에 스냅된다

### ME-010 더블클릭으로 MIDI 에디터 진입 시 커서 기본 모드
사전조건: 이벤트 디스플레이에 MIDI 파트가 존재, 커서 모드가 null
절차:
1. MIDI 파트를 더블클릭하여 MIDI 에디터를 연다
기대결과:
- 커서가 기본 모드(null)로 유지된다

### ME-011 커서 모드 null에서만 더블클릭 진입
사전조건: 이벤트 디스플레이에 MIDI 파트가 존재
절차:
1. Split 또는 Merge 모드를 활성화한다
2. MIDI 파트를 더블클릭한다
3. 커서 모드를 null로 만든다
4. MIDI 파트를 더블클릭한다
기대결과:
- 커서 모드가 null이 아닐 때는 MIDI 에디터가 열리지 않는다
- 커서 모드가 null일 때만 MIDI 에디터가 열린다

### ME-012 Split 모드 단일 클릭 시 노트 생성 방지
사전조건: MIDI 에디터가 열려 있고 Split 모드가 활성화됨
절차:
1. 노트 그리드에서 단일 클릭한다
기대결과:
- 노트가 생성되지 않는다

### ME-013 시간·피치 방향 노트 이동
사전조건: MIDI 에디터에서 노트를 드래그할 수 있는 상태
절차:
1. 노트를 클릭해 선택한다
2. 가로로 드래그해 시작 위치를 바꾼다
3. 세로로 드래그해 피치를 바꾼다
기대결과:
- 가로 이동은 시작 위치에 반영된다
- 세로 이동은 피치에 반영되고 유효 범위를 벗어나지 않는다

### ME-014 Ctrl 드래그 노트 복제
사전조건: MIDI 에디터에서 노트를 드래그할 수 있는 상태
절차:
1. 노트를 클릭해 선택한다
2. Ctrl을 누른 채 다른 위치로 드래그한다
기대결과:
- 원본 노트는 그대로 유지된다
- 드롭한 위치에 동일한 노트가 복제된다

### ME-015 드래그 중 복제 모드 전환
사전조건: MIDI 에디터에서 노트를 드래그할 수 있는 상태
절차:
1. 노트의 일반 드래그를 시작한다
2. 드래그 중 Ctrl을 눌렀다 뗀다
기대결과:
- Ctrl이 눌린 동안 복제 모드가 표시된다
- Ctrl을 뗀 뒤에는 일반 이동 모드로 돌아간다

### ME-016 일반 드래그 중 Split 방지
사전조건: MIDI 에디터가 열려 있고 노트를 드래그할 수 있음
절차:
1. 노트를 클릭해 드래그를 시작한다
2. 다른 노트 위를 지나 드롭한다
기대결과:
- 다른 노트에 Split 미리보기 라인이 나타나지 않는다
- 다른 노트가 분할되지 않는다

### ME-017 노트 복제 (Ctrl + 드래그)
사전조건: MIDI 에디터가 열려 있고 노트가 존재
절차:
1. 노트를 클릭하여 선택한다 (그립 상태)
2. Ctrl 키를 누른 상태에서 노트를 드래그하여 다른 위치로 이동한다
3. 마우스를 놓는다
4. 툴바의 Duplicate 버튼에 flash 효과가 나타나는지 확인한다
기대결과:
- 원본 노트는 원래 위치에 그대로 유지된다
- 드래그한 위치에 새로운 노트가 생성된다 (복제된 노트)
- 복제된 노트는 원본 노트와 동일한 피치, 벨로시티, 길이를 가진다
- 툴바의 Duplicate 버튼에 일시적으로 파란색 flash 효과가 표시된다 (약 200ms)
- 여러 노트를 선택한 상태에서 Ctrl + 드래그하면 모든 선택된 노트가 복제된다

### ME-018 다중 노트 클론 후 언두: 모든 클론된 노트가 한 번에 제거
사전조건: MIDI 에디터가 열려 있고 노트가 2개 이상 존재
절차:
1. 여러 노트를 선택한다 (예: 노트1, 노트2, 노트3)
2. Ctrl 키를 누른 상태에서 선택된 노트들을 드래그하여 다른 위치로 이동한다 (클론)
3. 클론된 노트들이 생성되었는지 확인한다 (예: 노트4, 노트5, 노트6)
4. Ctrl+Z 또는 Cmd+Z로 Undo 한다
기대결과:
- 언두 한 번에 모든 클론된 노트(노트4, 노트5, 노트6)가 동시에 제거된다
- 원본 노트(노트1, 노트2, 노트3)는 그대로 유지된다
- 한 번 더 언두를 해야 하는 것이 아니라 한 번의 언두로 모든 클론이 제거된다

### ME-019 Alt 드래그로 서스테인 범위 생성
사전조건: MIDI 에디터가 열려 있고 현재 파트에 서스테인 범위가 없는 구간이 존재
절차:
1. Sustain 탭을 선택한다
2. 빈 레인에서 Alt를 누른 채 가로로 드래그한다
3. 마우스를 놓는다
기대결과:
- 드래그 시작점과 끝점에 맞는 서스테인 범위가 한 개 생성된다
- 단순 클릭의 기본 한 박자 길이가 아니라 실제 드래그 길이가 적용된다

### ME-020 서스테인 범위 양쪽 리사이즈
사전조건: MIDI 에디터의 Sustain 탭에 기존 범위가 존재
절차:
1. 범위의 왼쪽 핸들을 드래그한다
2. 범위의 오른쪽 핸들을 드래그한다
3. 각 조작 직후 표시 위치와 폭을 확인한다
기대결과:
- 왼쪽 핸들은 시작 위치만 변경한다
- 오른쪽 핸들은 종료 위치만 변경한다
- 마우스를 놓은 직후 변경된 폭이 화면에 표시된다

### ME-021 편집한 서스테인 범위 유지와 재표시
사전조건: MIDI 에디터의 Sustain 탭에 기존 범위가 존재
절차:
1. 범위를 이동하거나 길이를 변경한다
2. MIDI 에디터를 닫는다
3. 같은 파트를 다시 열고 Sustain 탭을 선택한다
기대결과:
- 편집 결과가 CC64 이벤트에 저장된다
- 다시 연 화면에서 변경한 위치와 길이로 표시된다
- 다른 서스테인 범위는 그대로 유지된다

## Group Note Edit

- Input — 길이 960틱인 파트의 0틱과 480틱에 있는 길이 360틱 노트 두 개
- Steps — 함께 선택해 화살표로 옮기거나 마우스로 끝을 넘어 드래그한 뒤 실행 취소한다.
- Result — 시작 위치는 120틱과 600틱이며 미리보기도 같다. 실행 취소 한 번으로 원래 위치가 된다. 상대에게는 `patch` 이벤트 하나가 전달된다.
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — arrow keys move a note group without changing its shape and undo as one edit · mouse drag stops the whole group at the clip end and previews the result · quantize keeps a note that would snap past the clip end inside the clip
- Test — [History tests](../../../../scripts/history-tests/index.ts) — a group note edit is one history entry and one patch that peers can apply · a group offset is limited by the first note to reach an edge

[Specification](../../../specs/editor/30-midieditor.md#group-note-edit) · [Design](../../../design/editor/30-midieditor.md#group-note-edit)

## Sustain Range Drag Limit

- Input — 1920틱 파트의 480~960틱 페달
- Steps — 끝 너머와 시작 너머로 옮긴다.
- Result — 길이를 유지하고 파트 안에 남는다.
- Test — [Unit tests](../../../../scripts/unit-tests/index.ts) — a dragged sustain range keeps its length and stays inside the part

[Specification](../../../specs/editor/30-midieditor.md#sustain-range-drag-limit) · [Design](../../../design/editor/30-midieditor.md#sustain-range-drag-limit)

## Unchanged Resize

- Input — 다시 실행할 노트 이동이 남은 상태
- Steps — 노트 끝을 줄였다가 되돌리고 놓은 뒤 다시 실행한다.
- Result — 노트 이동이 적용된다.
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — a note resize that ends where it started keeps redo

[Specification](../../../specs/editor/30-midieditor.md#unchanged-resize) · [Design](../../../design/editor/30-midieditor.md#unchanged-resize)

## Pointer Release

- Input — 에디터의 음표 드래그와 어레인지의 파트 드래그
- Steps — 음표는 에디터 밖에서 놓거나 창 blur를 발생시킨다. 파트는 드래그 중 blur를 발생시킨 뒤 포인터를 더 움직인다.
- Result — 음표와 파트는 그 시점의 위치에 확정되고 포인터를 따라가지 않으며 에디터는 닫히지 않는다.
- Test — [Sequencer E2E](../../../../e2e/sequencer.spec.ts)
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — a note drag released outside the piano roll ends

[Specification](../../../specs/editor/30-midieditor.md#pointer-release) · [Design](../../../design/editor/30-midieditor.md#pointer-release)

## Horizontal Scroll

- Input — 확대한 긴 파트의 피아노 롤
- Steps — 롤을 Shift+휠로 옮긴 직후 벨로시티 영역에서 휠을 굴린다. 별도로 가로 휠 두 번을 연달아 보낸다.
- Result — 벨로시티 영역의 위치가 유지되고, 롤은 `overflow: hidden`으로 남지 않는다.
- Test — [Editor scroll E2E](../../../../e2e/editor-scroll.spec.ts)

[Specification](../../../specs/editor/30-midieditor.md#horizontal-scroll) · [Design](../../../design/editor/30-midieditor.md#horizontal-scroll)

## Select A Narrow Note

- Input: 32마디 파트를 기본 배율로 연 편집 창. 노트 폭은 약 2px, 5px, 8px, 12px, 40px.
- Steps: 가운데를 클릭, Ctrl+클릭, 끌고 바깥쪽 핸들에서 양끝을 끈다.
- Expected result: 가운데는 선택과 이동, 끝은 크기 조절이며 커서가 동작과 같다.
- Test — [narrow-note.spec.ts](../../../../e2e/narrow-note.spec.ts) — the middle of a note selects and moves it and its ends resize it
- Test — [timeline-ui-tests.ts](../../../../scripts/unit-tests/timeline-ui-tests.ts) — the middle of a narrow note stays free and both ends resize it

[Specification](../../../specs/editor/30-midieditor.md#note-press-zones) · [Design](../../../design/editor/30-midieditor.md#note-press-zones)

## Touching Note Ends

- Input: 같은 음높이에서 맞닿은 두 노트
- Steps: 뒤 노트의 왼쪽 끝 안쪽을 끈다.
- Expected result: 앞 노트의 길이는 유지되고 뒤 노트만 바뀐다.
- Test — [narrow-note.spec.ts](../../../../e2e/narrow-note.spec.ts) — touching narrow notes keep their own ends
- Test — [timeline-ui-tests.ts](../../../../scripts/unit-tests/timeline-ui-tests.ts) — an outer resize handle does not take a press inside a neighbour

[Specification](../../../specs/editor/30-midieditor.md#note-press-zones) · [Design](../../../design/editor/30-midieditor.md#note-press-zones)

## Split And Draw On A Narrow Note

- Input: 폭 약 2px, 5px, 8px, 12px, 40px 노트
- Steps: Split 모드로 노트를 누른다. Alt를 누른 채 노트 바로 옆 빈 레인에서 끈다.
- Expected result: 노트가 나뉘고, Alt 끌기는 크기 조절 없이 새 노트를 만든다.
- Test — [narrow-note.spec.ts](../../../../e2e/narrow-note.spec.ts) — split and draw modes work on a note

[Specification](../../../specs/editor/30-midieditor.md#note-press-zones) · [Design](../../../design/editor/30-midieditor.md#note-press-zones)

## Velocity Drag

- Input: 벨로시티 96과 88인 노트를 모두 선택
- Steps: 막대를 올렸다가 처음 위치를 지나 내려 놓고 실행 취소한다. 선택을 비우고 한 막대만 끈다.
- Result: 차이가 유지되며 실행 취소 한 번으로 돌아오고, 선택하지 않은 끌기는 한 노트만 바꾼다.
- Test: `e2e/clipboard-undo.spec.ts` → "drags the velocity of the selected notes together", `scripts/unit-tests/timeline-ui-tests.ts`

[Specification](../../../specs/editor/30-midieditor.md#velocity-drag) · [Design](../../../design/editor/30-midieditor.md#velocity-drag)
