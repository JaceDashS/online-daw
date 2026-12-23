# 이벤트 디스플레이 케이스 테스트

**Document Version**: 1.0  
**Software Version**: 0.1.0  
**Last Updated**: 2026-08-29

---

## 범위
- 이벤트 디스플레이의 MIDI 파트 생성/편집
- 더블클릭 및 히스토리(Undo/Redo) 동작
- 파트 삭제/복구 시 노트 보존

## 환경
- 브라우저: Chromium 계열, Firefox
- OS: Windows
- 앱: Vite 개발 서버

## 테스트 데이터
- 트랙 2개 이상이 있는 프로젝트
- 이벤트 디스플레이가 보이는 상태

## 테스트 케이스

### ED-001 더블클릭 자체는 히스토리에 기록되지 않음
사전조건: 이벤트 디스플레이에 MIDI 파트가 존재
절차:
1. MIDI 파트를 더블클릭하여 편집 상태로 들어간다
2. Ctrl+Z 또는 Cmd+Z를 누른다
기대결과:
- 더블클릭 자체는 히스토리에 기록되지 않아, Undo만으로 편집 진입이 되돌려지지 않는다

### ED-002 파트 삭제/Undo/Redo 후 노트 보존
사전조건: 새 MIDI 파트를 생성할 수 있는 상태
절차:
1. 이벤트 디스플레이에서 MIDI 파트를 생성한다
2. 생성한 MIDI 파트에 노트를 입력한다
3. MIDI 파트를 Undo 또는 Delete로 삭제한다
4. Redo 또는 Undo로 복구한다
기대결과:
- 복구된 MIDI 파트의 노트가 그대로 유지된다

### ED-003 타임라인과 트랙 리스트 스크롤 동기화
사전조건: 스크롤이 필요한 만큼 트랙 존재
절차:
1. 이벤트 디스플레이(타임라인)를 스크롤한다
기대결과:
- 트랙 리스트 스크롤 위치가 동기화된다

### ED-004 여러 MIDI 파트 삭제 후 Undo 복구 일괄성
사전조건: MIDI 파트가 2개 이상 선택 가능한 상태
절차:
1. 여러 MIDI 파트를 동시에 선택한다
2. Delete 또는 Backspace로 삭제한다
3. Ctrl+Z 또는 Cmd+Z로 Undo 한다
기대결과:
- 삭제된 MIDI 파트가 한 번에 모두 복구된다

### ED-005 Split 상태 해제 (1/3/4)
사전조건: 이벤트 디스플레이에서 Split 모드가 활성화된 상태
절차:
1. 1 키를 누른다
2. 3 키를 눌러 Split을 다시 켠다
3. 3 키를 다시 누른다
4. 3 키를 눌러 Split을 다시 켠다
5. 4 키를 누른다
기대결과:
- 1 키 입력 시 Split 모드가 해제된다
- 3 키 입력 시 Split 모드가 토글되어 해제된다
- 4 키 입력 시 Split 모드가 해제된다 (Merge 활성화)

### ED-006 Merge 상태 해제 (1/4/3)
사전조건: 이벤트 디스플레이에서 Merge 모드가 활성화된 상태
절차:
1. 1 키를 누른다
2. 4 키를 눌러 Merge를 다시 켠다
3. 4 키를 다시 누른다
4. 4 키를 눌러 Merge를 다시 켠다
5. 3 키를 누른다
기대결과:
- 1 키 입력 시 Merge 모드가 해제된다
- 4 키 입력 시 Merge 모드가 토글되어 해제된다
- 3 키 입력 시 Merge 모드가 해제된다 (Split 활성화)

### ED-007 Quantize 상태에서 Split 미리보기/절단 위치 스냅
사전조건: Quantize가 활성화되어 있고 Split 모드를 사용할 수 있는 상태
절차:
1. Quantize를 활성화한다
2. Split 모드를 활성화한다
3. MIDI 파트 위에서 마우스를 이동한다
4. 여러 위치에서 Split 미리보기 라인을 확인한다
5. Split을 실행한다
기대결과:
- Split 미리보기와 실제 절단 위치가 Quantize 그리드에 스냅된다

### ED-008 Split -> Quantize -> Split 재토글 시 커서 모드 해제
사전조건: 이벤트 디스플레이가 활성화된 상태
절차:
1. 3 키를 눌러 Split 모드를 켠다
2. Q 키를 눌러 Quantize를 토글한다
3. 3 키를 다시 눌러 Split 모드를 토글한다
기대결과:
- 커서 모드가 null(기본 상태)로 돌아간다

### ED-009 가로 이동 시 원래 트랙 유지
사전조건: 이벤트 디스플레이에서 MIDI 파트를 드래그할 수 있는 상태
절차:
1. MIDI 파트를 클릭해 선택한다
2. 같은 트랙 안에서 가로로 드래그한다
기대결과:
- 파트의 시작 위치만 변경된다
- 파트가 원래 트랙에 유지된다

### ED 010 Clone Parts

- Input: 채널 9와 릴리스 벨로시티 37이 있는 음표, 선택 필드가 없는 음표를 포함한 파트
- Steps: 하나 또는 여러 파트를 선택해 Ctrl을 누른 채 다른 위치로 드래그한다. 복제를 취소하고 다시 실행한 뒤 복사본을 편집한다.
- Result: 새 위치의 복사본에 모든 음표 속성이 유지된다. 없던 속성은 생기지 않으며 복사본의 편집과 실행 취소 기록은 원본에 영향을 주지 않는다.
- Design: [Part cloning](../../../design/editor/10-eventdisplay.md)
- Test: [scripts/history-tests/index.ts](../../../../scripts/history-tests/index.ts) — single and batch part clone preserves complete independent notes through undo/redo

### Cloned History

- Input: 노트 추가, 삭제, 변경, 분할, 병합 기록이 들어 있는 실행 취소 및 다시 실행 목록
- Steps: 편집 기록을 다른 파트로 복제하고 복사본에 저장된 음표 값을 바꾼다.
- Result: 두 목록의 기록은 각각 새 파트를 가리키며 원본 기록의 음표 값은 유지된다.
- Test: [scripts/history-tests/index.ts](../../../../scripts/history-tests/index.ts) — cloned note history owns nested snapshots in undo and redo stacks

### ED-011 드래그 중 복제 모드 전환
사전조건: 이벤트 디스플레이에서 MIDI 파트를 드래그할 수 있는 상태
절차:
1. MIDI 파트의 일반 드래그를 시작한다
2. 드래그 중 Ctrl을 눌렀다 뗀다
기대결과:
- Ctrl이 눌린 동안 복제 모드가 표시된다
- Ctrl을 뗀 뒤에는 일반 이동 모드로 돌아간다

### ED-012 일반 드래그 중 다른 MIDI 파트 Split 방지
사전조건: 이벤트 디스플레이에 MIDI 파트가 2개 이상 존재함
절차:
1. MIDI 파트를 클릭해 드래그를 시작한다
2. 다른 MIDI 파트 위를 지나 드롭한다
기대결과:
- 다른 MIDI 파트에 Split 미리보기 라인이 나타나지 않는다
- 다른 MIDI 파트가 분할되지 않는다

### ED-013 Merge: 감싸는 파트의 끝점 유지
사전조건: 이벤트 디스플레이에 같은 트랙에 속한 MIDI 파트 2개가 존재하며, 파트1이 파트2를 감싸고 있음 (파트1의 시작 < 파트2의 시작, 파트1의 끝 > 파트2의 끝)
절차:
1. Merge 모드를 활성화한다 (4 키)
2. 파트1과 파트2를 모두 선택한다
3. Merge를 실행한다
기대결과:
- 병합된 파트의 시작점은 파트1의 시작점이다
- 병합된 파트의 끝점은 파트1의 끝점이다 (파트2의 끝점이 아님)
- 두 파트의 모든 노트가 병합된 파트에 포함된다

### ED-014 Merge: 다중 선택 시 가장 먼저인 점과 가장 나중인 점 기준
사전조건: 이벤트 디스플레이에 같은 트랙에 속한 MIDI 파트 3개 이상이 존재
절차:
1. Merge 모드를 활성화한다 (4 키)
2. 여러 파트를 선택한다 (예: 파트1, 파트2, 파트3)
3. Merge를 실행한다
기대결과:
- 병합된 파트의 시작점은 선택된 파트들 중 가장 먼저인 점(가장 작은 시작점)이다
- 병합된 파트의 끝점은 선택된 파트들 중 가장 나중인 점(가장 큰 끝점)이다
- 모든 선택된 파트의 노트가 병합된 파트에 포함된다
- 원본 파트들은 삭제되고 하나의 병합된 파트만 남는다

### ED-015 Merge: 감싸는 파트와 다중 선택 조합
사전조건: 이벤트 디스플레이에 같은 트랙에 속한 MIDI 파트 3개 이상이 존재하며, 파트1이 파트2를 감싸고 있고, 파트3은 파트1과 겹치지 않음
절차:
1. Merge 모드를 활성화한다 (4 키)
2. 파트1, 파트2, 파트3을 모두 선택한다
3. Merge를 실행한다
기대결과:
- 병합된 파트의 시작점은 가장 먼저인 점(파트1의 시작점 또는 파트3의 시작점 중 작은 값)이다
- 병합된 파트의 끝점은 가장 나중인 점(파트1의 끝점 또는 파트3의 끝점 중 큰 값)이다
- 파트1이 파트2를 감싸고 있어도, 파트3의 끝점이 더 나중이면 파트3의 끝점이 병합된 파트의 끝점이 된다
- 모든 선택된 파트의 노트가 병합된 파트에 포함된다

### ED-016 여러 개 선택 후 그립: 모든 선택된 파트 드래그
사전조건: 이벤트 디스플레이에 같은 트랙에 속한 MIDI 파트 2개 이상이 존재
절차:
1. Ctrl 키를 누른 상태에서 여러 MIDI 파트를 선택한다 (예: 파트1, 파트2, 파트3)
2. Ctrl 키를 떼고 선택된 파트 중 하나(예: 파트2)를 클릭하여 그립을 잡는다
3. 드래그하여 다른 위치로 이동한다
4. 마우스를 놓는다
기대결과:
- 선택된 모든 파트(파트1, 파트2, 파트3)가 함께 드래그된다
- 모든 파트가 동일한 오프셋만큼 이동한다
- 파트 간 상대 위치가 유지된다

### ED-017 여러 개 선택 후 비선택 파트 클릭: 단일 선택으로 변경
사전조건: 이벤트 디스플레이에 같은 트랙에 속한 MIDI 파트 2개 이상이 존재
절차:
1. Ctrl 키를 누른 상태에서 여러 MIDI 파트를 선택한다 (예: 파트1, 파트2)
2. Ctrl 키를 떼고 선택되지 않은 다른 파트(예: 파트3)를 클릭한다
3. 드래그하여 다른 위치로 이동한다
4. 마우스를 놓는다
기대결과:
- 파트3만 선택되고 드래그된다
- 이전에 선택되었던 파트1, 파트2는 선택 해제된다
- 파트3만 이동한다

### ED-018 다중 클론 후 언두: 모든 클론된 파트가 한 번에 제거
사전조건: 이벤트 디스플레이에 같은 트랙에 속한 MIDI 파트 2개 이상이 존재
절차:
1. Ctrl 키를 누른 상태에서 여러 MIDI 파트를 선택한다 (예: 파트1, 파트2)
2. Ctrl 키를 누른 상태에서 선택된 파트들을 드래그하여 다른 위치로 이동한다 (클론)
3. 클론된 파트들이 생성되었는지 확인한다 (예: 파트3, 파트4)
4. Ctrl+Z 또는 Cmd+Z로 Undo 한다
기대결과:
- 언두 한 번에 모든 클론된 파트(파트3, 파트4)가 동시에 제거된다
- 원본 파트(파트1, 파트2)는 그대로 유지된다
- 한 번 더 언두를 해야 하는 것이 아니라 한 번의 언두로 모든 클론이 제거된다

### ED-019 다중 트랙 클론 미리보기: 모든 트랙의 미리보기 표시
사전조건: 이벤트 디스플레이에 서로 다른 트랙에 속한 MIDI 파트 2개 이상이 존재 (예: 트랙1의 파트1, 트랙2의 파트2)
절차:
1. Ctrl 키를 누른 상태에서 서로 다른 트랙의 MIDI 파트를 선택한다 (예: 트랙1의 파트1, 트랙2의 파트2)
2. Ctrl 키를 누른 상태에서 선택된 파트들을 드래그하여 다른 위치로 이동한다 (클론)
3. 드래그 중에 각 트랙에서 미리보기가 표시되는지 확인한다
기대결과:
- 트랙1에서 파트1의 미리보기가 표시된다
- 트랙2에서 파트2의 미리보기가 표시된다
- 모든 선택된 파트의 미리보기가 각각의 트랙에 올바르게 표시된다
- 미리보기가 표시되지 않는 트랙이 없어야 한다

### ED-020 MIDI 파트 선택 후 다른 트랙 선택 시 포커스 유지
사전조건: 이벤트 디스플레이에 여러 트랙이 존재하고, 최소 하나의 트랙에 MIDI 파트가 존재
절차:
1. MIDI 파트를 클릭하여 선택한다 (예: 트랙1의 파트1)
2. 믹서 또는 트랙 컨트롤에서 다른 트랙을 선택한다 (예: 트랙2)
3. 선택된 트랙이 유지되는지 확인한다
기대결과:
- MIDI 파트가 선택된 상태에서도 사용자가 선택한 트랙(트랙2)의 포커스가 유지된다
- 트랙 포커스가 강제로 MIDI 파트가 있는 트랙(트랙1)으로 돌아가지 않는다
- MIDI 파트 선택 상태는 유지되지만, 트랙 포커스는 사용자가 명시적으로 선택한 트랙에 유지된다

### ED-021 MIDI 파트 클릭 시 해당 트랙으로 포커스 이동
사전조건: 이벤트 디스플레이에 여러 트랙이 존재하고, 최소 하나의 트랙에 MIDI 파트가 존재
절차:
1. 다른 트랙을 선택한다 (예: 트랙2)
2. MIDI 파트를 클릭하여 선택한다 (예: 트랙1의 파트1)
3. 트랙 포커스가 변경되는지 확인한다
기대결과:
- MIDI 파트를 클릭하면 해당 파트가 속한 트랙(트랙1)으로 포커스가 이동한다
- 사용자가 MIDI 파트를 직접 클릭한 경우에만 트랙 포커스가 변경된다

## Part History

- Input — 삭제된 트랙, 중복된 복원 ID 또는 일부 대상이 사라진 묶음 편집과 별개의 유효한 편집 기록
- Steps — 지연 기록까지 반영한 뒤 실행 취소와 다시 실행을 각각 시도하고 저장한 프로젝트를 다시 연다.
- Result — 무효한 편집은 일부도 적용되지 않고 반대쪽 기록에 남지 않는다. 유효한 편집은 계속 사용할 수 있으며 프로젝트를 다시 열 수 있다.
- Test — [History tests](../../../../scripts/history-tests/index.ts)

[Specification](../../../specs/editor/10-eventdisplay.md#part-history) · [Design](../../../design/editor/10-eventdisplay.md#part-history)

## Group Drag

- Input — 시작 위치가 각각 0 또는 120틱인 첫 파트와 960틱인 두 번째 파트
- Steps — 스냅을 켜고 끈 상태에서 두 번째 파트를 잡고 480틱 왼쪽으로 옮긴다. 이동 및 복제 후 실행 취소와 다시 실행을 거쳐 JSON으로 저장하고 다시 연다.
- Result — 시작 위치는 각각 (0, 960) 또는 (0, 840)이 된다. 간격이 유지되고 JSON을 다시 열 수 있다.
- Test — [Drop calculations](../../../../scripts/unit-tests/index.ts) · [Store round trip](../../../../scripts/store-tests/index.ts)

[Specification](../../../specs/editor/10-eventdisplay.md#group-drag) · [Design](../../../design/editor/10-eventdisplay.md#group-drag)

## Shared Part Changes

- Input — 협업 중인 곡에서 선택한 파트 두 개
- Steps — Delete로 함께 삭제한 뒤 실행 취소하고 다시 실행한다.
- Result — 삭제, 복구, 재삭제가 파트마다 상대에게 전달된다.
- Test — [History tests](../../../../scripts/history-tests/index.ts) — deleting several clips reports every removal, and undo and redo report them too · a part update that replaces notes reports the new notes

[Design](../../../design/editor/10-eventdisplay.md#shared-part-changes)

## Modifier Chords

- Input — 선택한 트랙과 파트
- Steps — Ctrl+S, Ctrl+Q, Ctrl+M, Alt+S를 누른 뒤 S를 누른다.
- Result — 조합키는 솔로, 뮤트, 퀀타이즈를 바꾸지 않고 S만 솔로를 켠다.
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — modifier chords do not trigger the plain letter shortcuts · undo and redo in the editor accept uppercase key values

[Specification](../../../specs/editor/10-eventdisplay.md#modifier-chords) · [Design](../../../design/editor/10-eventdisplay.md#modifier-chords)

## Time Signature Change

- Input — 4/4의 반 마디 인접 파트 두 개, 노트, 101틱 페달
- Steps — 3/4로 바꾸고 실행 취소, 다시 실행한다.
- Result — 겹치지 않게 옮겨지고 실행 취소는 원래 값과 정확히 같다. 노트 실행 취소도 동작하며 상대에게는 파트마다 이벤트 하나가 전달된다.
- Test — [History tests](../../../../scripts/history-tests/index.ts) — time signature undo and redo restore parts, notes and pedal exactly · time signature change keeps note history usable before and after undo · time signature change sends one update per part that a peer can apply

[Specification](../../../specs/editor/10-eventdisplay.md#time-signature-change) · [Design](../../../design/editor/10-eventdisplay.md#time-signature-change)

## Split Edges and Held Pedal

- Input — 1920틱 파트와 여러 채널의 눌린 페달
- Steps — 경계로 반올림되는 위치에서 분할하고, 중간에서 분할한다.
- Result — 경계 분할은 거절되고, 중간 분할은 채널별 값을 유지한다.
- Test — [History tests](../../../../scripts/history-tests/index.ts) — a split that rounds onto a part edge is rejected · splitting carries the held pedal value of every channel

[Specification](../../../specs/editor/10-eventdisplay.md#split-edges-and-held-pedal) · [Design](../../../design/editor/10-eventdisplay.md#split-edges-and-held-pedal)

## Arrangement Grid

- Input — 3840틱에서 120 BPM이 60 BPM으로 바뀌는 곡. 7680틱의 파트와 768000틱의 파트
- Steps — 프로젝트를 열고 5마디 눈금 위치를 확인한 뒤 가로 스크롤을 먼 파트까지 옮긴다.
- Result — 7680틱 파트와 5마디 눈금은 모두 600px에 있고, 먼 파트가 화면에 보인다.
- Test — [Timeline unit tests](../../../../scripts/unit-tests/timeline-ui-tests.ts) · [Sequencer E2E](../../../../e2e/sequencer.spec.ts)

[Specification](../../../specs/editor/10-eventdisplay.md#arrangement-grid) · [Design](../../../design/editor/10-eventdisplay.md#arrangement-grid)

## Stale Selection

- Input — 선택한 파트
- Steps — UI 조작 없이 그 파트의 트랙을 삭제한다.
- Result — Duplicate가 비활성화되고 Inspector에 선택된 트랙이 없다고 표시된다.
- Test — [Sequencer E2E](../../../../e2e/sequencer.spec.ts)

[Specification](../../../specs/editor/10-eventdisplay.md#stale-selection) · [Design](../../../design/editor/10-eventdisplay.md#stale-selection)

## Clip Preview

- Input — 제자리에서 수정한 노트와 긴 클립
- Steps — 내용 서명을 다시 구하고 보이는 범위를 조금 옮긴다.
- Result — 수정하면 서명이 바뀌고, 16박 안의 스크롤에서는 그리는 범위가 같다.
- Test — [Timeline unit tests](../../../../scripts/unit-tests/timeline-ui-tests.ts)

[Design](../../../design/editor/10-eventdisplay.md#clip-preview)

## Vertical Scroll

- Input — 화면보다 긴 트랙 목록
- Steps — 어레인지에서 아래로 스크롤한다.
- Result — 트랙 헤더와 클립이 같은 거리만큼 움직인다.
- Test — [Sequencer E2E](../../../../e2e/sequencer.spec.ts)

[Design](../../../design/editor/10-eventdisplay.md#vertical-scroll)
