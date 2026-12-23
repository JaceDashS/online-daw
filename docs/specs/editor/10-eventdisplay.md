# Part Cloning

단일 및 다중 복제에서 음표의 채널과 릴리스 벨로시티를 포함한 모든 속성을 유지해야 한다. 실행 취소와 다시 실행으로 복사본을 복원해도 원본과 독립적으로 편집할 수 있어야 한다.

- Input: 채널 9, 릴리스 벨로시티 37인 음표가 있는 파트
- Steps: 파트를 복제하고 실행 취소 후 다시 실행한다.
- Result: 복사본의 채널은 9, 릴리스 벨로시티는 37이다.

[Design](../../design/editor/10-eventdisplay.md) · [Test cases](../../testing/test-cases/editor/10-eventdisplay.md)

