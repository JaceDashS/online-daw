# Piano Preview

흰 건반과 검은 건반은 마우스를 놓은 위치와 관계없이 처음 누른 음의 미리듣기를 종료해야 한다. 창이 포커스를 잃거나 에디터가 닫혀도 같은 규칙을 적용한다.

- Input: C4 건반을 누른 상태
- Steps: 건반 밖으로 이동해 마우스를 놓는다.
- Result: C4 미리듣기가 끝난다.

[Design](../../design/editor/30-midieditor.md) · [Test cases](../../testing/test-cases/editor/30-midieditor.md)

## Group Note Edit

여러 노트를 키보드나 마우스로 옮기면 그룹의 모양이 유지되어야 한다. 가장 먼저 파트 시작, 파트 끝, 음역 끝에 닿는 노트에서 그룹 전체가 멈춘다. 드래그 미리보기는 결과와 같다. 이동과 퀀타이즈는 실행 취소 한 번으로 되돌린다.

- Input: 길이 960틱인 파트의 0틱과 480틱에서 시작하는 길이 360틱 노트 두 개
- Steps: 두 노트를 선택하고 오른쪽 화살표를 한 번 누른 뒤 실행 취소한다.
- Result: 시작 위치는 120틱과 600틱이 되고, 실행 취소하면 0틱과 480틱으로 돌아간다.

[Design](../../design/editor/30-midieditor.md#group-note-edit) · [Test cases](../../testing/test-cases/editor/30-midieditor.md#group-note-edit)

## Release Outside Piano Roll

노트를 드래그하거나 그리는 중에 피아노 롤 밖에서 마우스 버튼을 놓아도 그 작업은 끝난다. 이후 마우스를 움직여도 노트가 따라오지 않는다.

- Input: 드래그 중인 노트
- Steps: 에디터 제목 위에서 버튼을 놓고 마우스를 다시 피아노 롤로 옮긴다.
- Result: 놓은 시점의 위치로 확정되며 더 움직이지 않는다.

[Design](../../design/editor/30-midieditor.md#release-outside-piano-roll) · [Test cases](../../testing/test-cases/editor/30-midieditor.md#release-outside-piano-roll)

## Sustain Range Drag Limit

서스테인 범위를 끌면 길이를 유지한 채 파트 시작과 끝 안에서만 움직인다. 퀀타이즈한 뒤에도 같다.

- Input: 길이 1920틱 파트의 480틱부터 960틱까지인 페달
- Steps: 오른쪽 끝 너머로 끈다.
- Result: 범위는 1440틱부터 1920틱까지다.

[Design](../../design/editor/30-midieditor.md#sustain-range-drag-limit) · [Test cases](../../testing/test-cases/editor/30-midieditor.md#sustain-range-drag-limit)

## Unchanged Resize

처음 길이로 되돌린 채 끝낸 리사이즈는 실행 취소 기록을 만들지 않아 다시 실행할 항목이 남는다.

- Input: 노트 이동을 실행 취소한 상태
- Steps: 노트 끝을 줄였다가 원래 위치로 되돌리고 놓은 뒤 다시 실행한다.
- Result: 노트 이동이 다시 적용된다.

[Design](../../design/editor/30-midieditor.md#unchanged-resize) · [Test cases](../../testing/test-cases/editor/30-midieditor.md#unchanged-resize)
