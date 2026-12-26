# First Song

처음 앱을 연 사용자가 설명 없이 8마디 반복을 만들 수 있게 하는 요구사항입니다.

- Design: [First Song](../../design/app/90-first-song.md)
- Scenarios: [First Song](../../testing/test-cases/app/90-first-song.md)

## Creating Parts

- 빈 레인의 두 번 누르기는 그 마디에 한 마디 파트를 만들고 선택합니다. 기존 파트와 겹치지 않으며, 겹칠 자리는 남은 틈만 채웁니다.
- 파트가 없는 트랙의 레인에는 짧은 안내를 보입니다.
- Alt+드래그, 상자 선택, 파트를 두 번 눌러 편집기를 여는 동작은 그대로입니다.

## Draw Tool

- 커서 모드 옆의 `Draw` 버튼이나 `2` 키로 켜고 끕니다. 편집기 머리글에도 같은 버튼이 있습니다.
- 편곡 화면에서는 드래그가 지나간 마디에 파트를 만듭니다. 피아노 롤에서는 누르면 노트를 만들고 드래그하면 길이를 정합니다.

## Note Length

- 두 번 누르기와 Draw 도구의 새 노트는 고른 길이(1/4, 1/8, 1/16, 1/32, last used)를 씁니다. 처음 값은 1/4입니다.
- last used는 마지막으로 누르거나 그리거나 길이를 바꾼 노트의 길이입니다.

## Drum Keys

- 드럼 트랙의 피아노 롤은 실제 샘플 맵의 악기 이름을 보이고, 샘플이 없는 건반을 구분해 표시합니다.

## Opening View

- 편집기는 파트의 노트가 가운데 오게 열립니다. 빈 드럼 파트는 소리가 나는 범위, 그 밖의 빈 파트는 C4 주변에서 열립니다.
- 작업 중에는 화면 위치를 옮기지 않습니다.

## New Project

- File 메뉴의 New에는 Empty, Drums + Bass + Lead(빈 8마디 파트를 가진 트랙 세 개), Demo song이 있습니다.
- MIDI를 열 때와 같은 기준(파트가 있거나 트랙이 둘 이상)으로 먼저 확인합니다. 협업 방에서는 파일 열기와 같이 거절합니다.
- 실행 취소 이력, 템포, 박자, 빠른 저장의 파일 이름, 복구본은 새로 시작합니다.

## Track Limit On Import

- 트랙이 10개를 넘는 MIDI 파일은 트랙 수를 보이고 가져올 트랙을 10개까지 고르게 합니다. 말없이 버리지 않습니다.

## Shortcut List

- `?` 키와 툴바의 `?` 버튼이 모든 단축키와 마우스 동작 목록을 엽니다. 목록은 `src/components/Help/shortcuts.ts` 한 곳에 있습니다.

## Toolbar Menus

- File과 Collaboration 메뉴는 호버, 클릭, 터치, Enter, Space로 열립니다. 클릭한 메뉴는 포인터가 벗어나도 남습니다.
- 다시 누르기, Escape, 바깥 누르기, 포커스 이탈로 닫힙니다.

## Keyboard Scope

- `2`와 `?`는 글 입력 칸, 키를 직접 쓰는 영역(Inspector 탭 목록, Todo 탭, 툴바 메뉴), 열린 대화상자 앞에서 동작하지 않습니다.

## Layout And Language

- 기본 트랙 높이에서 악기 선택이 보입니다.
- 트랙이 많아도 버전, About Developer, Feedback은 트랙 목록을 가리지 않습니다.
- QA 화면을 뺀 화면 문구는 영어입니다.

## Example

- Input: 앱을 처음 연 사용자
- Steps: File, New, Drums + Bass + Lead를 고르고, Draw를 켠 뒤 파트를 열어 마디마다 노트를 누르고 Play를 누릅니다.
- Result: 세 트랙의 8마디 반복이 재생됩니다.
