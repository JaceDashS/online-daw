# Part Cloning

단일 및 다중 복제에서 음표의 채널과 릴리스 벨로시티를 포함한 모든 속성을 유지해야 한다. 실행 취소와 다시 실행으로 복사본을 복원해도 원본과 독립적으로 편집할 수 있어야 한다.

- Input: 채널 9, 릴리스 벨로시티 37인 음표가 있는 파트
- Steps: 파트를 복제하고 실행 취소 후 다시 실행한다.
- Result: 복사본의 채널은 9, 릴리스 벨로시티는 37이다.

[Design](../../design/editor/10-eventdisplay.md) · [Test cases](../../testing/test-cases/editor/10-eventdisplay.md)

## Part History

트랙을 삭제한 뒤 실행 취소나 다시 실행을 해도 해당 트랙의 파트가 고아 상태로 복원되지 않아야 한다. 여러 파트를 함께 편집한 경우 일부만 적용할 수 없으며 다음 유효한 기록을 처리한다.

- Input — 트랙 1의 파트 이동 후 트랙 2의 파트를 지우고 트랙 2를 삭제한다.
- Steps — 한 번 실행 취소한다.
- Result — 트랙 1의 이동만 취소된다. 저장한 프로젝트를 다시 열 수 있다.

[Design](../../design/editor/10-eventdisplay.md#part-history) · [Tests](../../testing/test-cases/editor/10-eventdisplay.md#part-history)

## Group Drag

여러 파트를 이동하거나 복제할 때 선택한 파트 전체가 0틱 이후에 있어야 한다. 스냅을 켜도 파트 사이의 간격이 유지되어야 한다.

- Input — 120틱과 960틱에서 시작하는 두 파트
- Steps — 뒤쪽 파트를 잡고 왼쪽으로 480틱 이동한다.
- Result — 두 시작 위치는 0틱과 840틱이다.

[Design](../../design/editor/10-eventdisplay.md#group-drag) · [Tests](../../testing/test-cases/editor/10-eventdisplay.md#group-drag)

## Modifier Chords

한 글자 단축키(Q, N, F, M, S, 1, 3, 4, V)는 Ctrl, Meta, Alt가 눌리지 않았을 때만 동작한다. 조합키는 저장, 찾기 같은 브라우저와 앱의 다른 단축키에 남긴다.

- Input: 트랙이 선택된 상태
- Steps: Ctrl+S를 눌러 저장한다.
- Result: 저장 창만 열리고 트랙의 솔로 상태는 바뀌지 않는다.

[Test cases](../../testing/test-cases/editor/10-eventdisplay.md#modifier-chords)
