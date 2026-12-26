# Project Replacement

[Design](../../../design/app/30-project-save-load-specification.md) · [Specification](../../../specs/app/30-project-save-load-specification.md#project-replacement)

## Failed Replacement

- Input: 편집 이력이 남은 곡 A와 미지원 버전, 빈 타이밍 객체, 유효하지 않은 템포, 중복 ID, 없는 트랙 참조, 잘못된 음표·컨트롤·이펙트 중 하나가 들어 있는 후보 프로젝트
- Steps: 각 후보를 로드하고 현재 프로젝트와 인덱스, 변경 알림, 문서 세대를 검사한 뒤 실행 취소한다.
- Result: 교체는 실패하고 알림은 발생하지 않는다. A의 객체와 인덱스, 문서 세대가 유지되고 A의 편집을 취소할 수 있다.
- Test: [scripts/store-tests/index.ts](../../../../scripts/store-tests/index.ts) — projectState: malformed loads preserve document, indexes, histories and notifications

## Atomic Desktop Saves

- Input: 기존 파일과 한글이 포함된 JSON 또는 바이너리 MIDI 데이터
- Steps: 정상 저장한 후 부분 쓰기 오류와 이름 변경 오류를 각각 주입한다.
- Result: 성공 시 새 바이트가 모두 기록된다. 실패 시 원본 바이트가 유지되며 임시 파일은 남지 않는다.
- Test: [project-file-tests.ts](../../../../scripts/unit-tests/project-file-tests.ts) — desktop atomic saves replace complete Unicode JSON and binary MIDI without leftover temporary files · desktop atomic saves preserve original bytes and clean temporary files after partial write or rename failure

## Destination Permissions

- Input: 읽기 전용 파일, 기존 파일을 가리키는 심볼릭 링크, 일시적으로 잠긴 Windows 파일
- Steps: 각 경로에 새 내용을 저장한다.
- Result: 읽기 전용 파일은 거부하고 기존 링크는 유지하며 대상 파일의 모드를 보존한다. 일시적인 잠금이 해제되면 교체가 성공한다.
- Test: [project-file-tests.ts](../../../../scripts/unit-tests/project-file-tests.ts) — desktop atomic saves preserve permissions and reject read-only destinations · desktop atomic saves retry transient Windows rename failures · desktop atomic saves follow existing symlinks without replacing the link

## Concurrent Saves

- Input: 같은 경로에 연속 저장한 서로 다른 두 버전
- Steps: 첫 쓰기를 지연시킨 뒤 두 번째 쓰기를 요청한다. 첫 요청을 실패시키는 경우도 확인한다.
- Result: 두 번째 버전이 최종 파일에 남고 실패한 요청은 뒤의 저장 요청을 막지 않는다.
- Test: [project-file-tests.ts](../../../../scripts/unit-tests/project-file-tests.ts) — desktop overlapping saves commit in invocation order and a failed save releases the destination queue

## File Formats

- Input: MIDI를 저장할 때 선택한 JSON 파일과 JSON을 가리키는 MIDI 심볼릭 링크
- Steps: 두 대상에 각각 저장한 뒤 같은 형식의 링크로 다시 시도한다.
- Result: 형식이 다른 대상에는 쓰지 않고 같은 형식의 링크는 보존한다.
- Test: [project-file-tests.ts](../../../../scripts/unit-tests/project-file-tests.ts) — native saves reject mismatched selected and resolved extensions while retaining same-format symlinks

## Companion Destination

- Input: A.json, 기존 A.mid, 별도로 선택할 B.mid
- Steps: B.mid를 같은 폴더 또는 다른 폴더에 저장하거나 MIDI 대화상자를 취소한다. JSON을 다시 열어 빠른 저장을 시도한다.
- Result: 직접 선택하기 전에는 A.mid를 덮어쓰지 않는다. 같은 폴더에 저장한 경우에만 B.mid가 기록된다. 취소하면 JSON만 저장하고 문서 교체 전 대화상자의 결과는 무시한다.
- Test: [project-file-tests.ts](../../../../scripts/unit-tests/project-file-tests.ts) — native Save As records actual sibling MIDI basename only after both saves succeed · first native quick save after reopen requests a safe sibling location and cancel retains JSON-only saving · native save follow-ups discard stale dialog bindings and metadata rewrites

## Legacy And Trimmed Parts

- Input: 구형 마디 기반 파트, 960 PPQN 프로젝트, 음수 상대 위치의 음표와 컨트롤, 길이 0인 컨트롤 전용 파트
- Steps: 각 프로젝트를 로드해 파트와 음표의 틱을 확인한다.
- Result: 구형 파트와 음표는 같은 해상도로 변환된다. 잘라낸 영역의 원본 값과 선택 필드가 없는 음표도 보존된다.
- Test: [store-tests](../../../../scripts/store-tests/index.ts) — actual measure-based legacy parts and notes migrate before validation · legacy conversion preserves an existing nondefault PPQN · signed offsets, trimmed notes, optional channels and zero-length CC parts load

## Track Fields

- Input: 이름이나 악기명이 없는 트랙, 잘못된 음소거 값, 정상 QA 프로젝트와 유한한 1 초과 트랙 게인
- Steps: 각각 불러와 현재 프로젝트를 확인한다.
- Result: 잘못된 필드로 인한 교체를 막고 QA 프로젝트와 1 초과 게인은 그대로 허용한다.
- Test: [store-tests](../../../../scripts/store-tests/index.ts) — malformed loads preserve document, indexes, histories and notifications · generated QA fixture and finite track gains above unity still load

## Valid Replacement

- Input: 기존 형식의 BPM과 박자 정보가 있는 프로젝트 및 정상적인 버전 2 프로젝트
- Steps: 각 프로젝트를 스토어에 로드한다.
- Result: 기존 형식은 마이그레이션되며 새 문서를 열 때마다 문서 세대가 한 번씩 증가한다.
- Test: [scripts/store-tests/index.ts](../../../../scripts/store-tests/index.ts) — projectState: valid empty timing maps and legacy timing defaults still load

## Collaboration

- Input — 별도 브라우저의 호스트와 참여자, JSON 프로젝트와 단일 트랙 MIDI
- Steps — 양쪽에서 JSON을 열고 참여자가 MIDI를 가져온 다음 방을 나가 같은 JSON을 다시 연다.
- Result — 방 안에서는 양쪽 모두 교체 경고가 표시된다. 새 MIDI 파트만 공유되고 퇴장 후에는 참여자만 로컬 곡으로 교체된다.
- Test — [Collaboration workflow](../../../../e2e/collaboration.spec.ts)

[Specification](../../../specs/app/30-project-save-load-specification.md#collaboration) · [Design](../../../design/app/30-project-save-load-specification.md#collaboration)

## Desktop Save Destinations

- Input: 대화상자에서 고르지 않은 JSON 경로, 열기·Save As·MIDI 대상 대화상자에서 고른 경로
- Steps: `save-file-handle`로 각 경로에 저장한다.
- Result: 고르지 않은 파일은 그대로이고 고른 파일만 바뀐다.
- Test: [electron-tests.ts](../../../../scripts/sync-tests/electron-tests.ts) — only paths chosen in a dialog can be overwritten

## Composition Keys In The Save Dialog

- Input — 조합 중인 파일 이름
- Steps — Enter로 글자를 확정한다.
- Result — 대화상자가 열린 채 유지된다.
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — Enter that confirms composed text does not submit the save dialog

[Specification](../../../specs/app/30-project-save-load-specification.md#composition-keys-in-the-save-dialog) · [Design](../../../design/app/30-project-save-load-specification.md#composition-keys-in-the-save-dialog)

## File Menu During MIDI Import

- Input — 파트가 있는 프로젝트와 네이티브 MIDI 파일
- Steps — Load MIDI를 선택한다.
- Result — 대화상자가 열리고 메뉴는 닫힌다.
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — the File menu closes when a native MIDI load asks how to import

[Specification](../../../specs/app/30-project-save-load-specification.md#file-menu-during-midi-import) · [Design](../../../design/app/30-project-save-load-specification.md#file-menu-during-midi-import)

## Latest File Wins

- Input — 읽기가 느린 파일과 그 뒤에 고른 파일
- Steps — 두 파일을 차례로 연다.
- Result — 나중 파일의 내용이 남는다.
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — a slow project read does not replace a file opened after it

[Specification](../../../specs/app/30-project-save-load-specification.md#latest-file-wins) · [Design](../../../design/app/30-project-save-load-specification.md#latest-file-wins)

## Undo A Merged Import

- Input — 클립이 여러 개인 MIDI 파일
- Steps — 현재 프로젝트에 합치고 실행 취소한다.
- Result — 합친 클립이 모두 사라진다.
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — one undo removes every clip of a merged MIDI import

[Specification](../../../specs/app/30-project-save-load-specification.md#undo-a-merged-import) · [Design](../../../design/app/30-project-save-load-specification.md#undo-a-merged-import)

## Project Replacement Event

- Input — 파트 200개인 프로젝트, 그리고 노트를 선택한 채 열린 에디터
- Steps — 프로젝트를 교체한다.
- Result — 이벤트는 세 개이고 에디터는 새 노트를 보이거나 닫힌다.
- Test — [Store tests](../../../../scripts/store-tests/index.ts) — setProject announces a replacement with one event however many parts it has
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — an open editor follows a project replacement and closes when its clip is gone

[Specification](../../../specs/app/30-project-save-load-specification.md#project-replacement-event) · [Design](../../../design/app/30-project-save-load-specification.md#project-replacement-event)

## Late Demo Response

- Input — 응답이 늦는 초기 데모
- Steps — 데모가 도착하기 전에 다른 프로젝트를 열고 응답을 보낸다.
- Result — 연 프로젝트가 남는다.
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — a demo that arrives late does not replace a project opened meanwhile

[Design](../../../design/app/30-project-save-load-specification.md)

## Song Range And Midi Export

### Save Keeps Every Note
- Input — 음표 398개의 데모 곡
- Steps — Ctrl+S로 저장하고, Save as MIDI를 기본 선택으로 저장한다.
- Result — 두 `.mid`에 음표가 398개씩 있다.
- Test — [song-range.spec.ts](../../../../e2e/song-range.spec.ts) — Ctrl+S writes every note of the demo song, Save as MIDI writes the whole demo song by default

### Range Choice
- Input — 범위가 있는 프로젝트
- Steps — Save as MIDI에서 Range를 고른다.
- Result — 창의 마디와 음표 수가 저장된 파일과 같다. 범위가 없으면 선택 항목이 없다.
- Test — [song-range.spec.ts](../../../../e2e/song-range.spec.ts) — Save as MIDI offers the range and shows what will be written
- Test — [loop-playback-tests.ts](../../../../scripts/unit-tests/loop-playback-tests.ts) — the export summary counts the whole song or only the range

### Range Stays In The File
- Input — 범위가 있는 프로젝트
- Steps — 저장한 뒤 범위 없는 파일을 열고, 저장한 파일을 다시 연다.
- Result — 마디 값이 버전 2 파일에 남고 `locatorStart`는 없다. 범위는 연 파일을 따른다.
- Test — [song-range.spec.ts](../../../../e2e/song-range.spec.ts) — the range is saved with the project and replaced with the next one

### Old Automatic Range
- Input — `locatorStart`와 마디 값 `1`, `9`가 있는 옛 파일
- Steps — 파일을 연다.
- Result — 범위가 없다. 다른 마디 값은 유지한다.
- Test — [loop-playback-tests.ts](../../../../scripts/unit-tests/loop-playback-tests.ts) — loading ignores locator seconds and the old automatic range

[Specification](../../../specs/app/30-project-save-load-specification.md#midi-export-range) · [Design](../../../design/app/30-project-save-load-specification.md#song-range-and-midi-export)
