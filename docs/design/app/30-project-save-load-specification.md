# Project Replacement

[SaveLoadButtons.tsx](../../../src/components/Toolbar/SaveLoadButtons.tsx)는 웹과 Electron에서 JSON의 외부 구조를 검사한다. 파일 정보는 로드에 성공한 후 연결한다. [projectState.ts](../../../src/store/projectState.ts)의 `setProject`는 입력 프로젝트에 기존 마이그레이션과 기본 타이밍 처리를 적용한 뒤 PPQN, 템포와 박자 이벤트, 트랙과 파트의 ID를 확인한다. 빈 이벤트 배열에는 기존 기본값을 사용한다.

[projectMigration.ts](../../../src/store/projectMigration.ts)의 `migrateProjectAtLoad`는 구형 마디 기반 파트와 음표에 기존 PPQN을 적용해 틱으로 변환한다. `validateProjectForLoad`는 트랙과 파트 ID 집합으로 중복과 누락된 참조를 검사하고 음표, 컨트롤 변경, 이펙트 값을 확인한다. 잘린 음표와 컨트롤 변경의 음수 상대 위치 및 길이 0인 컨트롤 전용 파트는 허용한다.

검증에 실패하면 현재 프로젝트를 교체하거나 인덱스와 편집 기록을 변경하기 전에 예외를 던진다. 성공하면 기존 교체 절차에 따라 스토어를 갱신하고 변경을 알린다.

```mermaid
flowchart LR
  A[Prepare candidate] --> B{Valid timing and IDs}
  B -->|No| C[Keep current project]
  B -->|Yes| D[Apply project and notify]
```

## Desktop Save

[main.ts](../../../electron/main.ts)의 `save-file`과 `save-file-handle`은 선택한 파일 경로와 UTF-8 텍스트 또는 MIDI 바이트를 [atomicWriteFile](../../../electron/atomicWrite.ts)에 전달한다. 기존 심볼릭 링크는 대상 경로로 해석하고 쓰기 권한과 모드를 확인한다. 같은 폴더에 배타적으로 생성한 임시 파일을 쓰고 동기화한 뒤 닫아서 원본 경로로 이름을 바꾼다. Windows에서 일시적으로 대상이 잠기면 제한된 횟수만 다시 시도한다. 실패하면 이번 호출이 만든 임시 파일만 정리하고 오류를 전달한다.

```mermaid
flowchart LR
    A[Write temporary file] --> B[Sync and close]
    B --> C[Rename over destination]
    A -->|Failure| D[Keep original]
    B -->|Failure| D
    C -->|Failure| D
```

파일 하나의 쓰기가 성공하면 해당 저장 요청이 완료된다. JSON과 MIDI 파일을 하나의 트랜잭션으로 묶지 않는다.

동일한 실제 대상에 대한 쓰기는 요청 순서대로 실행하며 실패 뒤에도 다음 저장을 진행한다. 선택한 경로와 심볼릭 링크를 해석한 실제 경로 모두 형식에 맞는 확장자여야 한다. JSON은 `.json`, MIDI는 `.mid` 또는 `.midi`를 사용한다.

[projectFiles.ts](../../../src/components/Toolbar/projectFiles.ts)는 열어 둔 단일 JSON 파일의 빠른 저장을 맡는다. [decodeSelectedFile](../../../electron/loadedFile.ts)이 돌려주는 MIDI 파일명은 제안용이다. 다시 연 파일의 첫 `quickSaveNativeProject`는 MIDI 대상을 선택받는다. 같은 폴더에 저장하면 실제 파일명만 JSON에 반영한다. `boundFile`은 문서 세대가 일치하는 저장 대상만 반환하고, 저장 시도 번호와 문서 세대로 이전 대화상자의 결과를 걸러낸다.

[Specification](../../specs/app/30-project-save-load-specification.md#desktop-save-destination) · [Tests](../../testing/test-cases/app/30-project-save-load-specification.md#atomic-desktop-saves)

## Song Folder Storage

- Input: 현재 `Project`, 소리 저장소, 고른 폴더
- Output: `project.json`, `song.mid`, `audio/`
- Code: [songFolder.ts](../../../src/core/songStorage/songFolder.ts)의 `writeSong`과 `readSong`, [songProject.ts](../../../src/core/songStorage/songProject.ts)의 `songContent`와 `adoptSong`, [platformFolders.ts](../../../src/core/songStorage/platformFolders.ts), [webFolder.ts](../../../src/core/songStorage/webFolder.ts), [desktopFolder.ts](../../../src/core/songStorage/desktopFolder.ts)

`SongFolder` 인터페이스 하나를 플랫폼별로 구현하고 쓰는 순서는 `writeSong`에만 둔다. 웹은 `createWritable`이 `close`에서 파일을 바꾸고, 데스크톱은 `atomicWriteFile`을 쓴다. 0바이트 소리 파일은 끊긴 저장의 흔적으로 보고 다시 쓴다. 지울 후보는 쓰기 전에 읽은 `project.json`의 `audioFiles`다. 이미 곡이 있던 폴더에 `project.json`이 없으면 `gone`으로 실패한다.

내용은 저장을 시작한 순간에 직렬화하고, 폴더 저장은 요청 순서대로 실행한다. 새 폴더는 저장 창의 확인(사용자 동작) 안에서 바로 선택창을 연다. 없거나 빈 폴더만 쓰고 아니면 `이름 (2)`부터 시도한다. 첫 저장이 쓰는 중에 실패하면 만든 폴더가 남고, 다시 저장하면 다음 이름을 쓴다.

```mermaid
flowchart LR
    A[songContent] --> B[new sounds]
    B --> C[project.json]
    C --> D[song.mid]
    D --> E[remove unused sounds]
```

- Input: `a`, `b`를 나열한 폴더와 `b`, `c`를 쓰는 곡
- Steps: 저장한다.
- Result: `c.wav`, `project.json`, `song.mid`를 쓴 뒤 `a.wav`만 지운다.

[Specification](../../specs/app/30-project-save-load-specification.md#song-folder) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#song-folder-storage) · [Architecture](../../architecture/10-overview.md#project-storage)

## Sound Assets

- Input: 소리 바이트와 설명(원래 이름, 확장자, sample rate, 채널, frames)
- Output: ID. 메타데이터는 `Project.audioFiles`, 바이트는 저장소
- Code: [soundStore.ts](../../../src/core/sounds/soundStore.ts), [soundBytes.ts](../../../src/core/sounds/soundBytes.ts), [sounds.ts](../../../src/domain/sounds.ts), [soundLoss.ts](../../../src/core/sounds/soundLoss.ts)

| 함수 | 동작 |
|---|---|
| `addSound(data, description)` | 저장소에 넣고 목록에 더한 뒤 `sounds` 이벤트를 알리고 ID를 돌려준다 |
| `getSound(id)` / `hasSound(id)` | 데이터(Blob) 또는 있는지 여부 |
| `listSounds()` / `missingSounds()` | 곡이 쓰는 소리와 그중 데이터가 없는 것 |
| `restoreSound(id, data)` | 파일에서 읽은 데이터를 넣는다 |
| `setSoundUsage(provider)` | 곡이 쓰는 ID를 알려 준다. 정하지 않으면 목록 전체다 |

오디오 트랙을 더할 때는 `setSoundUsage`에 파트와 실행 취소 기록이 가리키는 ID를 모두 돌려주는 함수를 넣는다. 그래야 지운 소리가 저장에서 빠지고 되살릴 수 있는 소리는 남는다.

데이터는 OPFS의 `sound-cache/<page id>/`에 둔다. 페이지는 Web Locks를 들고 있고, 다음 시작에 락이 없는 폴더를 지운다. OPFS나 Web Locks가 없거나 쓰기에 실패하면 Blob으로 들고 있는다. 폴더나 ZIP에서 연 소리도 여기로 복사하므로 원본이 없어져도 Save As가 온전하다. 문서가 바뀌면 새 문서의 목록에 없는 데이터를 지운다. 데스크톱 저장은 파일 하나씩 IPC로 보내므로 그동안만 그 파일이 힙에 올라온다.

디스크에 있는 ID를 따로 기억해 `hasUnsavedSounds`를 정한다. 곡을 바꾸는 경로는 `confirmSoundLoss`를 먼저 기다리고, `beforeunload`는 같은 조건에서 막는다. Electron은 `will-prevent-unload`에서 [main.ts](../../../electron/main.ts)가 확인 창을 띄운다.

- Input: 저장하지 않은 소리가 있는 곡
- Steps: 다른 JSON 파일을 고르고 `Cancel`을 누른다.
- Result: 곡과 소리가 그대로다.

[Specification](../../specs/app/30-project-save-load-specification.md#unsaved-sound) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#sound-assets) · [Recovery design](70-project-recovery.md)

## Zip Archive

- Input: 노래 폴더와 같은 항목, 또는 사용자가 고른 ZIP
- Output: 압축하지 않은 ZIP Blob, 또는 `project.json`과 소리
- Code: [zip.ts](../../../src/core/songStorage/zip.ts), [songZip.ts](../../../src/core/songStorage/songZip.ts)

쓸 때는 CRC만 조각으로 읽어 계산하고 데이터는 Blob 그대로 이어 붙인다. 읽을 때는 중앙 디렉터리를 기준으로 하며 `store`는 잘라 쓰고 `deflate`는 `DecompressionStream('deflate-raw')`로 풀되 선언한 크기를 넘으면 멈춘다. CRC, 암호화, 압축 방식, 경로(`..`, 역슬래시, 절대 경로), 중복 이름, 항목 수와 전체 크기를 확인한다. ZIP64와 분할 압축은 받지 않는다. `project.json`은 맨 위나 폴더 하나 안에 하나만 있어야 하고 `__MACOSX`는 무시한다.

- Input: macOS에서 다시 압축한 곡 폴더
- Steps: Load Project File로 연다.
- Result: 곡과 소리가 열린다.

[Specification](../../specs/app/30-project-save-load-specification.md#zip-fallback) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#zip-archive)

## Desktop Folder Access

- Input: 렌더러의 폴더 ID, 파일 이름, 바이트
- Output: 허용한 폴더 안의 파일
- Code: [songFolders.ts](../../../electron/songFolders.ts), [songNames.ts](../../../electron/songNames.ts), [preload.ts](../../../electron/preload.ts)

경로는 메인 프로세스의 대화상자에서만 정해지고 렌더러는 ID만 받는다. 파일 이름은 `project.json`, `song.mid`, `audio/<id>.<ext>`만 허용한다. `audio` 폴더와 대상 파일이 링크이면 거절하고, 없어진 폴더는 다시 만들지 않는다. 이름 규칙은 렌더러도 쓰며, 메인 빌드의 출력 경로를 지키려고 `electron/`에 둔다.

- Input: 허용한 ID와 `audio/../../x.wav`
- Steps: `song-folder-write`를 부른다.
- Result: 거절하고 아무것도 쓰지 않는다.

[Specification](../../specs/app/30-project-save-load-specification.md#desktop-save-destination) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#desktop-folder-access)

## Invalid Timing

- Input: 편집 기록이 있는 프로젝트와 템포 맵이 없는 타이밍 객체
- Steps: 새 프로젝트를 `setProject`에 전달한다.
- Result: 오류가 발생하며 기존 프로젝트와 문서 세대가 그대로 유지된다.

[Specification](../../specs/app/30-project-save-load-specification.md#project-replacement) · [Architecture](../../architecture/20-data-flow.md) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md)

## Collaboration

[collaborationSession.ts](../../../src/core/sync/collaborationSession.ts)의 `isCollaborationSessionActive`는 연결된 상대가 없어도 방 코드가 있으면 참이다. 전체 교체는 트랙과 파트가 함께 전파되지 않으므로 [SaveLoadButtons](../../../src/components/Toolbar/SaveLoadButtons.tsx)와 [DawPage](../../../src/pages/DawPage.tsx)는 비동기 작업 뒤에도 방 상태를 확인한다. MIDI 추가에는 기존 `planMidiMerge`와 트랙 및 파트 추가 액션을 사용한다.

```mermaid
flowchart LR
    A[Local file] --> B{Room active?}
    B -- No --> C[Standalone load]
    B -- Yes --> D{Add MIDI?}
    D -- Yes --> E[Sync track and part additions]
    D -- No --> F[Keep shared project]
```

[Specification](../../specs/app/30-project-save-load-specification.md#collaboration) · [Tests](../../testing/test-cases/app/30-project-save-load-specification.md#collaboration)

## Desktop Save Destinations

[main.ts](../../../electron/main.ts)는 `load-file`과 MIDI만 받는 `save-file`이 돌려준 경로를 메모리 집합에 보관하고, `save-file-handle`은 집합에 없는 경로를 거절한다. 렌더러가 보낸 임의의 `.json`·`.mid` 경로는 쓰지 않는다.

## Composition Keys In The Save Dialog

[SaveLoadButtons.tsx](../../../src/components/Toolbar/SaveLoadButtons.tsx)의 이름 입력은 `isComposing` 또는 keyCode 229인 키를 무시한다.

- Input — 조합 중인 파일 이름
- Output — 대화상자가 열린 채 유지된다.

[Specification](../../specs/app/30-project-save-load-specification.md#composition-keys-in-the-save-dialog) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#composition-keys-in-the-save-dialog) · [Architecture](../../architecture/20-data-flow.md)

## File Menu During MIDI Import

[SaveLoadButtons.tsx](../../../src/components/Toolbar/SaveLoadButtons.tsx)의 `handleLoadMidi`는 확인 대화상자를 열 때 메뉴도 닫는다.

- Input — 파트가 있는 프로젝트와 네이티브 MIDI 파일
- Output — 대화상자가 열리고 메뉴는 닫힌다.

[Specification](../../specs/app/30-project-save-load-specification.md#file-menu-during-midi-import) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#file-menu-during-midi-import) · [Architecture](../../architecture/20-data-flow.md)

## Latest File Wins

[SaveLoadButtons.tsx](../../../src/components/Toolbar/SaveLoadButtons.tsx)는 읽기마다 번호를 매기고 가장 최근 번호의 결과만 적용한다.

- Input — 읽기가 느린 파일과 그 뒤에 고른 파일
- Output — 나중 파일의 내용이 남는다.

[Specification](../../specs/app/30-project-save-load-specification.md#latest-file-wins) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#latest-file-wins) · [Architecture](../../architecture/20-data-flow.md)

## Undo A Merged Import

[midiPartActions.ts](../../../src/store/midiPartActions.ts)의 `addMidiParts`가 파트 묶음을 히스토리 하나로 기록한다.

- Input — 클립이 여러 개인 MIDI 파일
- Output — 합친 클립이 모두 사라진다.

[Specification](../../specs/app/30-project-save-load-specification.md#undo-a-merged-import) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#undo-a-merged-import) · [Architecture](../../architecture/20-data-flow.md)

## Project Replacement Event

[projectState.ts](../../../src/store/projectState.ts)의 `setProject`는 `bpm`, `timeSignature`, `replace` 이벤트를 하나씩 발행한다. 파트에 의존하는 구독자는 `replace`에서 전체를 다시 읽는다. 파트 200개에서 프로젝트 이벤트는 202개에서 3개로 줄었다. 화면 갱신까지의 시간은 렌더링이 대부분이라 약 112ms로 같았다.

- Input — 새 프로젝트
- Output — `replace` 이벤트 하나

[Specification](../../specs/app/30-project-save-load-specification.md#project-replacement-event) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#project-replacement-event) · [Architecture](../../architecture/20-data-flow.md)

## Recovery Copy

Folder, zip and single file saves report success to the [recovery copy](70-project-recovery.md) after the project is written. A cancelled or failed save reports nothing.

## Song Range And Midi Export

- Input: `Project.exportRangeMeasureStart`/`End`, 저장 창의 선택
- Output: JSON의 마디 값과 SMF 바이트
- Code: [songRange.ts](../../../src/domain/songRange.ts)의 `readSongRange`와 `normalizeLoadedRange`, [projectActions.ts](../../../src/store/projectActions.ts)의 `setSongRange`, [midiExportSummary.ts](../../../src/components/Toolbar/midiExportSummary.ts)의 `summarizeMidiExport`, [SaveLoadButtons.tsx](../../../src/components/Toolbar/SaveLoadButtons.tsx)

`setSongRange`는 tick을 마디 값으로 바꿔 프로젝트에 쓰고 `locator` 이벤트를 알린다. 불러올 때는 [projectState.ts](../../../src/store/projectState.ts)가 `normalizeLoadedRange`로 옛 초 단위 키와 잘못된 값을 정리한다. Save와 Ctrl+S는 범위를 넘기지 않고 `exportProjectToMidiFile`을 호출한다. 저장 창의 음표 수는 실제 내보내기 결과인 `exportProjectToSmf`의 NoteOn을 세므로 기록되는 파일과 같다. 창이 열린 동안 프로젝트가 바뀌면 다시 센다.

```mermaid
flowchart LR
    A[Save as MIDI] --> B{Range chosen}
    B -->|No| C[Export whole song]
    B -->|Yes| D[Export range ticks]
    E[Save or Ctrl S] --> C
```

- Input: 2마디부터 3마디까지의 범위
- Steps: 창에서 Range를 고른다.
- Result: 창에 `Writes bars 2 to 3`과 음표 수가 보이고 그 수의 음표가 저장된다.

[Specification](../../specs/app/30-project-save-load-specification.md#midi-export-range) · [Architecture](../../architecture/20-data-flow.md) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#song-range-and-midi-export)

## New Project And Track Selection

File, New and the track selection for large MIDI files use the same replacement path. See [First Song Design](90-first-song.md).
