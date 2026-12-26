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

## Pointer Release

음표 그리기와 드래그는 피아노 롤 밖에서 버튼을 놓거나 창이 포커스를 잃어도 끝나야 한다. 에디터 안에서 누른 뒤 바깥에서 놓아도 에디터는 닫히지 않는다.

- Input — 음표를 한 박 옮기는 드래그
- Steps — 에디터 위쪽 바깥에서 버튼을 놓는다.
- Result — 음표는 옮긴 위치에 확정되고 에디터는 열려 있다.

[Design](../../design/editor/30-midieditor.md#pointer-release) · [Tests](../../testing/test-cases/editor/30-midieditor.md#pointer-release)

## Horizontal Scroll

피아노 롤의 momentum 차단은 사용자가 직접 요청한 스크롤을 되돌리지 않는다. 가로 휠을 연달아 굴려도 세로 스크롤이 계속 가능해야 한다.

- Input — 피아노 롤을 Shift+휠로 스크롤한 직후의 벨로시티 영역 휠
- Steps — 벨로시티 영역에서 Shift+휠을 굴린다.
- Result — 벨로시티 영역의 스크롤이 적용되어 유지된다.

[Design](../../design/editor/30-midieditor.md#horizontal-scroll) · [Tests](../../testing/test-cases/editor/30-midieditor.md#horizontal-scroll)

## Note Press Zones

노트의 가운데를 누르면 폭과 관계없이 선택하고 옮긴다. 길이는 양끝에서만 바꾼다. 노트 바깥 4px도 크기 조절 핸들이며, 안쪽 핸들은 4px와 노트 폭의 1/4 중 작은 값이다. 바깥 핸들은 다른 노트의 안쪽에는 적용하지 않는다. 호버 커서는 누를 때의 동작과 같아야 한다. 선택된 노트가 있으면 선택된 노트의 핸들만 동작한다.

- Input: 폭 5px 노트
- Steps: 가운데를 클릭한다.
- Result: 노트가 선택되고 길이는 바뀌지 않는다.

[Design](../../design/editor/30-midieditor.md#note-press-zones) · [Test cases](../../testing/test-cases/editor/30-midieditor.md#select-a-narrow-note)

## Velocity Drag

선택한 노트의 벨로시티 막대를 끌면 선택한 노트가 모두 같은 양만큼 바뀌고 각각 1에서 127 안에 머문다. 놓기 전에 되돌아오면 처음의 차이가 되살아난다. 선택하지 않은 노트의 막대는 그 노트만 바꾼다. 끄는 동안 값을 보인다. 겹친 막대는 선택한 노트가 위에 있고 포인터 아래의 막대에 테두리가 생긴다. 실행 취소 한 단계이며 방에는 묶음 하나로 간다.

- Input: 벨로시티 96과 88인 선택한 노트 두 개
- Steps: 한 막대를 위로 크게 끌었다가 처음 위치로 되돌린다.
- Result: 127과 127이 되었다가 96과 88로 돌아온다.

[Design](../../design/editor/30-midieditor.md#velocity-drag) · [Test cases](../../testing/test-cases/editor/30-midieditor.md#velocity-drag)
