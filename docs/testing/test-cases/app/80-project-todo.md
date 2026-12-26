# Project Todo

- Spec: [Project Todo](../../../specs/app/80-project-todo.md)
- Design: [Project Todo](../../../design/app/80-project-todo.md)

## Editing And Focus

- Input: QA 프로젝트에서 Todo 탭을 열고 항목 네 개를 추가한다.
- Steps: 편집(Enter, Escape, 필드 이탈, 빈 제목), Open 필터에서 완료, 위아래 이동, 삭제를 차례로 한다.
- Result: 제목과 순서가 조작대로 바뀌고, 숨은 항목의 순서는 유지되며, 포커스는 body로 가지 않는다.
- Test: `e2e/project-todo.spec.ts` → "adds, edits, completes, filters, moves and deletes without losing the focus"

## Keyboard Only

- Input: 클립 하나를 선택하고 탭을 화살표로 옮긴다.
- Steps: 패널에서 글자, Space, Delete, Backspace, Ctrl+Z를 누르고 버튼을 Enter와 Space로 실행한다.
- Result: 버튼이 동작하고 재생과 클립은 바뀌지 않는다.
- Test: `e2e/project-todo.spec.ts` → "works with the keyboard only and keeps its keys away from the app shortcuts"

## Composition Enter

- Input: 입력란과 편집 필드에 조합 중인 글자가 있다.
- Steps: `isComposing` 또는 keyCode 229인 Enter를 보낸다.
- Result: 항목이 추가되거나 저장되지 않고 필드가 유지된다. 실제 OS 입력기는 수동으로 확인해야 한다.
- Test: `e2e/project-todo.spec.ts` → "does not add or save while a composition is being confirmed"

## Limits And Broken Lists

- Input: 깨진 항목 두 개가 있는 파일, 201자 제목, 500개 목록.
- Steps: 파일을 열고 추가와 편집을 시도한다.
- Result: 곡이 열리고 버린 수를 한 번 알린다. 긴 제목과 501번째 항목은 거절되고 입력한 글은 남는다.
- Test: `e2e/project-todo.spec.ts` → "shows the length and item limits and repairs a broken list with one warning"

## Repair Rules

- Input: 잘못된 타입, 겹친 ID, 없는 ID, 잘못된 시각, 긴 제목, 배열이 아닌 값, 501개.
- Steps: `setProject`로 연다. 복구 확인(`checkLoadableProject`) 뒤에도 연다.
- Result: 유효한 항목만 남고 ID와 시각이 고쳐지며 긴 제목과 초과 항목은 유지된다. 알림은 한 번이다.
- Test: `scripts/unit-tests/project-todo-tests.ts` → "loading keeps valid items, repairs ids and dates and warns once with the dropped count"

## Actions And Events

- Input: 목록에 바뀌는 호출과 바뀌지 않는 호출을 한다.
- Steps: 발행되는 이벤트와 `updatedAt`을 확인한다.
- Result: 바뀐 호출만 `todos` 이벤트 하나를 보낸다. 이동은 시각을 바꾸지 않는다.
- Test: `scripts/unit-tests/project-todo-tests.ts` → "rename and completion update updatedAt only when something changes"

## History And Playback

- Input: 노트를 추가한 뒤 Todo를 추가하고, 재생 컨트롤러가 구독 중이다.
- Steps: Todo 편집과 노트 실행 취소, 다시 실행을 섞는다.
- Result: 노트 히스토리는 그대로 동작하고 재생 예약은 다시 만들지 않는다.
- Test: `scripts/unit-tests/project-todo-tests.ts` → "Todo edits leave the note undo and redo history alone", "playback does not refresh anything for a Todo edit"

## Save And Reopen

- Input: 완료 항목과 미완료 항목이 있는 프로젝트.
- Steps: Inspector를 숨겼다 열고 저장한 뒤 다른 파일을 열고 저장한 파일을 다시 연다.
- Result: 탭과 목록이 남고, 파일의 버전은 2이며, 다른 파일에서는 목록이 비고, 다시 열면 같은 목록이다.
- Test: `e2e/project-todo.spec.ts` → "saves the list in the project file, reopens it and keeps tab and list across hiding"

## Recovery

- Input: 재생 중에 Todo를 추가한다.
- Steps: 사본이 써진 뒤 새로고침하고 `Recover`를 고른다.
- Result: 재생은 이어졌고 복구한 프로젝트에 항목이 있다.
- Test: `e2e/project-todo.spec.ts` → "recovers a Todo edit after a reload, and a Todo edit does not stop playback"

## Room Lists

- Input: 호스트와 게스트가 각자 목록을 가진 채 같은 방에 들어간다.
- Steps: 양쪽에서 항목을 추가하고 게스트의 피어 연결을 한 번 실패시킨 뒤 방을 나간다.
- Result: 게스트는 빈 목록으로 시작하고 재연결 뒤에도 자기 항목만 남는다. 호스트 목록은 그대로이며 경고가 없다.
- Test: `e2e/project-todo.spec.ts` → "keeps each side of a room to its own list, also after a peer retry"; `scripts/sync-tests/index.ts` → "a guest starts a session with an empty list and keeps what it wrote on later host states"

## Older Peer

- Input: 호스트가 보낸 상태에 `todos`가 들어 있다.
- Steps: 게스트가 적용한다.
- Result: 받은 목록은 버리고 알림도 내지 않는다. 새 호스트는 목록을 보내지 않는다.
- Test: `scripts/sync-tests/index.ts` → "the host never sends its Todo list and a Todo edit sends nothing"
