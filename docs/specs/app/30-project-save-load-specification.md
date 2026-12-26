# 프로젝트 세이브/로드 명세서

**Document Version**: 2.0  
**Software Version**: 0.1.0  
**Last Updated**: 2026-12-27

---

## 개요

이 문서는 Online DAW의 프로젝트 세이브/로드 기능에 대한 설계 명세서입니다. 프로젝트는 [노래 폴더](#song-folder) 하나에 JSON, MIDI, 소리 파일로 저장합니다. 폴더를 쓸 수 없는 브라우저는 같은 내용의 [ZIP](#zip-fallback)을 받습니다.

[Design](../../design/app/30-project-save-load-specification.md) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md)

## Song Folder

```text
<song name>/
  project.json      지금의 프로젝트 형식
  song.mid          곡 전체 MIDI
  audio/<id>.<ext>  소리 파일
```

- 처음 저장할 때 자리를 고르게 하고 그 안에 곡 폴더를 새로 만듭니다. 이후 Save와 Ctrl+S는 묻지 않고 그 폴더에 씁니다.
- 불러온 폴더의 곡은 그 폴더에 저장합니다.
- Save As는 새 폴더를 만들고 소리를 모두 복사하며, 곡은 새 폴더에서 이어집니다. 폴더를 쓸 수 있는 환경에만 있습니다.
- 비어 있지 않은 폴더와 같은 이름의 파일에는 쓰지 않습니다. `이름 (2)`처럼 비어 있는 이름을 씁니다.
- 소리 파일은 다시 쓰지 않습니다. 새 소리, `project.json`, `song.mid` 순서로 쓰며 파일 하나는 끝까지 써야 바뀝니다. 저장이 중간에 끊겨도 앞 곡을 읽을 수 있습니다.
- 저장이 모두 성공한 뒤, 앞 `project.json`에 있었고 이제 쓰이지 않는 소리만 지웁니다. 실행 취소로 되살아날 수 있는 소리는 남깁니다. 그 밖의 파일은 지우지 않습니다.
- 폴더가 옮겨지거나 이름이 바뀌거나 지워졌으면 아무것도 쓰지 않고 알린 뒤 다시 자리를 고르게 합니다. 쓰기 권한이 거절되거나 만료되면 저장하지 않았다고 알립니다.
- File 메뉴 맨 위에 저장 위치(폴더, 파일, ZIP) 또는 `Not saved yet`을 보여 줍니다.

- Input: 저장한 적 없는 곡과, 내용이 있는 `My Song` 폴더가 이미 있는 자리
- Steps: Ctrl+S에서 이름을 `My Song`으로 적고 그 자리를 고른 뒤, 편집하고 다시 Ctrl+S를 누른다.
- Result: `My Song (2)`가 만들어지고 두 번째 저장은 묻지 않고 그 폴더에 쓴다.

### Sound Files

`project.json`의 선택 필드 `audioFiles`가 소리를 나열합니다. 소리가 없으면 필드를 쓰지 않으므로 파일은 이전 버전이 읽는 형식 그대로입니다. 버전은 2를 유지합니다.

| 필드 | 내용 |
|---|---|
| `id` | 바뀌지 않는 ID (영문, 숫자, `-`, `_`) |
| `file` | `audio/` 안의 이름. `<id>.<확장자>` |
| `originalName` | 가져오거나 녹음한 원래 이름 |
| `sampleRate` | Hz |
| `channels` | 채널 수 |
| `frames` | 채널 하나의 샘플 수 |
| `byteLength` | 파일 크기 |

소리를 쓰는 조각은 선택 필드 `audioClips`에, 오디오 트랙은 `kind: "audio"`로 저장합니다. 뜻과 복구 규칙은 [Audio Tracks](../audio/90-audio-tracks.md#model)를 따릅니다.

형식이 어긋난 항목은 읽을 때 버립니다. 파일이 없는 항목은 목록에 남기고 곡을 열며, 빠진 수를 한 번 알리고 File 메뉴에 표시합니다.

### Unsaved Sound

디스크에 저장하지 않은 소리가 있으면 곡을 바꾸기 전(새 곡, 열기, MIDI를 새 곡으로, 방 참가)과 창을 닫거나 새로고침하기 전에 먼저 묻습니다. 복구 사본에는 소리를 담지 않습니다.

## Zip Fallback

폴더를 고를 수 없는 브라우저(Firefox, Safari)에서 Save는 노래 폴더와 같은 내용을 담은 `<song name>.zip` 하나를 받으며, 저장 창에서 폴더에 저장할 수 없다고 알립니다. Load는 모든 환경에서 이 ZIP을 받습니다. 운영체제가 다시 압축한 ZIP도 받고, 깨졌거나 지원하지 않거나 너무 큰 입력(항목 10,000개, 2 GiB 초과)은 메시지와 함께 거절합니다.

## Single Json Files

예전 `.json` 파일은 그대로 열립니다. 소리가 없으면 Save는 계속 그 파일을 대상으로 합니다(웹은 같은 이름의 다운로드, 데스크톱은 덮어쓰기). 소리가 있으면 폴더가 필요한 이유를 알리고 폴더를 만듭니다.

## 파일 형식

```mermaid
graph LR
    A[프로젝트 데이터] --> B[JSON 파일<br/>.json]
    A --> C[MIDI 파일<br/>.mid]
    
    B --> B1[DAW 전용 데이터]
    B1 --> B1a[프로젝트 메타데이터]
    B1 --> B1b[트랙 설정]
    B1 --> B1c[마스터 채널]
    B1 --> B1d[곡 범위]
    B1 --> B1e[UI 상태]
    
    C --> C1[표준 MIDI 데이터]
    C1 --> C1a[MIDI 노트]
    C1 --> C1b[템포 정보]
    C1 --> C1c[타임 시그니처]
    C1 --> C1d[Control Change]
    C1 --> C1e[트랙 이름]
    
    style A fill:#e1f5ff
    style B fill:#c8e6c9
    style C fill:#fff9c4
```

### 1. JSON 파일 (`.json`)
- **목적**: MIDI 표준에 포함되지 않는 DAW 전용 데이터 저장
- **파일명**: `project.json` (또는 사용자 지정)
- **포함 데이터**:
  - 프로젝트 메타데이터 (버전 정보)
  - 트랙 설정 (볼륨, 패닝, 이펙트)
  - 마스터 채널 설정 (볼륨, 패닝, 이펙트)
  - 곡 범위 (마디 기준, 선택 사항)
- UI 상태는 저장되지 않음. 반복 켜짐 상태도 저장하지 않음

### 2. MIDI 파일 (`.mid`)
- **목적**: 표준 MIDI 파일 형식으로 음악 데이터 저장
- **파일명**: `project.mid` (또는 사용자 지정)
- **포함 데이터**:
  - MIDI 노트 데이터
  - 템포 정보 (BPM)
  - 타임 시그니처
  - Control Change 이벤트 (예: Sustain CC64)
  - 트랙 이름 (메타 이벤트)

## 데이터 분류

### JSON에 저장되는 데이터 (MIDI에 저장 불가능)

#### 1. 트랙 설정
```typescript
interface Track {
  id: string;
  name: string;
  instrument: string;
  volume: number;        // 0.0 ~ 1.0 (옛 파일은 더 큰 값을 가질 수 있음)
  pan: number;           // -1.0 ~ 1.0
  effects: Effect[];     // 이펙트 체인
  solo: boolean;
  mute: boolean;
  mutedBySolo: boolean;
  previousMute?: boolean;
}
```

#### 2. 마스터 채널 설정
```typescript
{
  masterVolume: number;    // 0.0 ~ 1.0 (옛 파일은 더 큰 값을 가질 수 있음)
  masterPan: number;       // -1.0 ~ 1.0
  masterEffects: Effect[]; // 마스터 이펙트 체인
}
```

#### 3. 곡 범위
```typescript
{
  exportRangeMeasureStart?: number | null; // 0부터 세는 마디 (소수 가능), 포함
  exportRangeMeasureEnd?: number | null;   // 포함하지 않음
}
```

#### 4. 프로젝트 메타데이터
```typescript
{
  version: number;        // 프로젝트 포맷 버전 (현재: 2)
  // savedAt, savedBy: 현재 구현에서 저장·사용하지 않음
}
```

#### 5. 프로젝트 Todo
```typescript
{
  settings?: { audioBufferSize?: number }; // 선택 필드. [Audio Settings](../audio/80-audio-settings.md)
  todos?: ProjectTodo[];   // 선택 필드. 없으면 빈 목록
}
```
항목의 형식, 상한, 깨진 데이터 처리는 [Project Todo](80-project-todo.md)를 따른다. MIDI 파일에는 저장하지 않으며, 깨진 `todos`는 로드를 거절하는 사유가 아니다.

### MIDI에 저장되는 데이터

#### 1. 음악 데이터
- MIDI 노트 (피치, 속도, 위치, 길이)
- Control Change 이벤트
- 템포 이벤트 (BPM)
- 타임 시그니처 이벤트

#### 2. 트랙 정보 (제한적)
- 트랙 이름 (Track Name 메타 이벤트)

## 프로젝트 저장 구조

```mermaid
erDiagram
    SavedProject ||--o{ Track : contains
    SavedProject ||--|| MidiProjectTiming : has
    SavedProject ||--o{ MidiPart : contains
    SavedProject ||--|| MasterChannel : has
    SavedProject ||--o| SongRange : has
    MidiPart }o--|| Track : belongs_to
    MidiPart ||--o{ MidiNote : contains
    MidiPart ||--o{ MidiControlChange : contains
    
    SavedProject {
        string midiFileName
        array todos
    }
    Track {
        string id
        string name
        string instrument
        number volume
        number pan
        array effects
    }
    MidiPart {
        string id
        string trackId
        number startTick
        number durationTicks
    }
```

### JSON 파일 구조

```typescript
interface SavedProject extends Project {
  // 관련 MIDI 파일 정보 (선택적)
  midiFileName?: string;  // 함께 저장된 MIDI 파일명 (예: "project.mid")
}
```

**참고:** 현재 구현에서는 `midiParts`에 노트 데이터와 선택적 `controlChanges`가 모두 포함됩니다. MIDI 파일은 선택적으로 내보내는 산출물이며, 저장의 필수 소스가 아닙니다.

### 저장 프로세스

```mermaid
flowchart TD
    A[Save] --> B{저장 대상}
    B -->|폴더| C[묻지 않고 폴더에 쓰기]
    B -->|소리 없는 .json| D[그 파일에 저장]
    B -->|없음 또는 소리 있는 .json| E{폴더를 고를 수 있나}
    E -->|예| F[자리 선택 후 새 폴더]
    E -->|아니오| G[ZIP 다운로드]
```

Save와 Ctrl+S의 MIDI는 곡 범위와 관계없이 항상 곡 전체다. Save as MIDI에서 범위를 고른 경우, 범위와 겹치는 음은 원래 위치와 길이를 유지하며, 그 음이 재생과 같게 들리도록 서스테인 페달(CC64)은 범위 시작 시점의 상태와 음이 끝날 때까지의 변화, 해제를 함께 내보낸다.

## 프로젝트 로드 구조

### 로드 프로세스

```mermaid
flowchart TD
    A[Load Project Folder] --> C[project.json 읽기]
    B[Load Project File: json 또는 zip] --> C
    C --> D{구조와 타이밍, ID 검사}
    D -->|실패| E[알림, 현재 작업 유지]
    D -->|성공| F{저장하지 않은 소리}
    F -->|있음| G[먼저 확인]
    F -->|없음| H[setProject]
    G -->|계속| H
```

폴더를 고를 수 없는 브라우저에는 `Load Project` 하나만 있고 `.json`과 `.zip`을 받는다. 연 프로젝트의 곡 범위를 쓰고, 없으면 범위 없이 시작한다. 이전 곡의 범위는 남지 않는다.

### JSON 파일 검증

```typescript
// 파일 선택 단계의 1차 검사
function isValidProject(obj: unknown): obj is Project {
  if (typeof obj !== 'object' || obj === null) {
    return false;
  }
  
  const project = obj as Record<string, unknown>;
  
  // 필수 필드 검증 (실제 구현 기준)
  const hasTracks = Array.isArray(project.tracks);
  const hasMidiParts = Array.isArray(project.midiParts);
  const legacy = project.version === undefined || project.version === 1;
  return hasTracks && hasMidiParts && (legacy || (project.version === 2 && project.timing !== undefined));
}
```

## Song Range

곡 범위는 반복 재생과 부분 내보내기가 함께 쓰는 선택 사항이며 기본값은 없음이다. 마디 단위로 저장하므로 템포나 박자를 바꿔도 같은 마디에 남는다. 파일 버전은 2를 유지한다.

- 옛 파일의 `locatorStart`/`locatorEnd`(초)는 읽지 않고 다시 저장하지 않는다.
- 옛 앱이 자동으로 넣던 2~10마디 범위(`1`~`9`)는 `locatorStart`나 `locatorEnd` 키가 있는 파일에서는 범위 없음으로 읽는다.
- 잘못된 값(끝이 시작 이하, 음수, 숫자가 아닌 값)은 범위 없음으로 읽는다.

## Midi Export Range

MIDI 내보내기는 기본이 곡 전체다. Save와 Ctrl+S의 `.mid`는 항상 곡 전체다. Save as MIDI 창은 범위가 있을 때 `Whole song`(기본)과 `Range, bars a to b`를 제공하고, 언제나 기록될 마디와 음표 수를 보여 준다.

- Input: 398개 음표의 데모 곡과 2마디 범위
- Steps: Ctrl+S로 저장하고, Save as MIDI에서 범위를 고르지 않고 저장한다.
- Result: 두 `.mid` 파일에 음표 398개가 모두 있다.

[Design](../../design/app/30-project-save-load-specification.md#song-range-and-midi-export) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#song-range-and-midi-export) · [Loop playback](../audio/60-loop-playback.md)

## Project Replacement

파일의 버전은 1 또는 2여야 하며 버전이 없으면 레거시 형식으로 처리한다. 트랙 ID와 파트 ID는 각 종류 안에서 고유해야 한다. 파트는 존재하는 트랙을 참조해야 한다. 변환 후 시간 정보, 음표, 컨트롤 변경과 이펙트 구조를 확인한다. 검증에 실패하면 현재 작업, 실행 취소 기록과 빠른 저장 대상을 유지해야 한다.

- Input: 작업 중인 곡 A와 `timing: {}`인 JSON 파일 B
- Steps: B를 연 뒤 A에서 마지막 편집을 실행 취소한다.
- Result: B는 열리지 않고 A의 마지막 편집만 취소된다. 빠른 저장 대상은 A로 유지된다.

[Design](../../design/app/30-project-save-load-specification.md) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md)

## 구현 현황

- 화면은 `src/components/Toolbar/SaveLoadButtons.tsx`, 폴더와 ZIP은 `src/core/songStorage/`, 소리 저장소는 `src/core/sounds/`에 있음 (웹 + Electron).
- JSON 저장은 메모리상의 `Project`에 `midiFileName`을 추가해 저장함. 폴더와 ZIP에서는 `song.mid`.
- MIDI Export는 `src/core/midi/MidiExporter.ts`의 `exportProjectToMidiFile`을 사용함.

## 데이터 마이그레이션

### 버전 관리

- **버전 1**: 레거시 포맷 (measure 기반)
- **버전 2**: 현재 포맷 (tick 기반, SMF 표준 정합)

### 마이그레이션 전략

1. **버전 확인**
   - JSON 파일의 `version` 필드 확인
   - 없으면 버전 1로 간주

2. **자동 마이그레이션**
   - `migrateProjectAtLoad()` 함수 사용
   - measure → tick 변환
   - 레거시 필드 제거

3. **호환성 유지**
   - 이전 버전 파일도 로드 가능
   - 자동으로 최신 버전으로 변환

## 에러 처리

### 저장 시 에러

- JSON 직렬화 실패
- MIDI 생성 실패
- 파일 다운로드 실패

### 로드 시 에러

- 파일 형식 오류
- JSON 파싱 실패
- 타입 검증 실패
- 마이그레이션 실패

### 에러 메시지

- 사용자 친화적인 에러 메시지 표시
- 콘솔에 상세 에러 로그
- 복구 가능한 에러는 자동 처리

## 보안 고려사항

1. **파일 검증**
   - 파일 크기 제한
   - JSON 구조 검증
   - 악성 코드 주입 방지

2. **데이터 무결성**
   - 타입 검증
   - 범위 검증 (볼륨, 패닝 등)
   - 필수 필드 검증

## 성능 고려사항

1. **대용량 프로젝트**
   - JSON 파일 크기 최적화
   - 불필요한 데이터 제외
   - 압축 고려 (선택적)

2. **로딩 시간**
   - 점진적 로딩 (선택적)
   - 로딩 인디케이터
   - 백그라운드 처리

## 향후 확장 계획

1. **클라우드 저장**
   - 브라우저 로컬 스토리지
   - IndexedDB
   - 원격 서버 동기화

2. **버전 관리**
   - 자동 백업
   - 히스토리 관리
   - 변경 추적

3. **협업 기능**
   - 실시간 동기화
   - 충돌 해결
   - 권한 관리

## 참고 자료

- [MIDI 1.0 Specification](https://www.midi.org/specifications-old/item/the-midi-1.0-specification)
- [Standard MIDI File Format](https://www.midi.org/specifications-old/item/standard-midi-files-smf)
- [Project Type Definition](../../../src/types/project.ts)

## MIDI Import and Export

SMF export clips note endpoints to their owning part before range overlap filtering. JSON retains the original editable note lengths and signed offsets.
When merging MIDI into an open song, the selected destination slots are reused and only missing tracks are appended. Absolute endpoints and controller positions are rescaled to the destination PPQN; its tempo map and existing instruments remain in effect. Opening as a new project preserves source timing.
SMF export allocates channels across the project, not per track. Piano/bass/lead/pad emit programs 0/33/80/89 at tick zero before notes. Drums use MIDI channel 10; mixed imported lanes retain percussion routing. Conflicting melodic routes use spare channels without displacing a nonconflicting explicit route; if none remains the source channel is kept and a warning is logged. JSON channel data is never modified.

## Desktop save destination

기존 파일을 덮어쓸 때 새 데이터의 쓰기와 동기화가 완료되기 전까지 원본을 유지한다. 교체에 실패하면 오류를 알린다. JSON과 MIDI는 각자 저장되므로 MIDI 저장 실패나 취소가 먼저 저장된 JSON을 되돌리지는 않는다.

- Input: 기존 프로젝트 파일 A와 저장 도중 디스크 쓰기 오류
- Steps: Electron에서 A를 덮어쓰고 실패 후 다시 연다.
- Result: A에는 이전에 저장한 내용이 그대로 남는다.

[Desktop save design](../../design/app/30-project-save-load-specification.md#desktop-save) · [Failure tests](../../testing/test-cases/app/30-project-save-load-specification.md#atomic-desktop-saves)

A native destination belongs to the active document. Replacing the document invalidates its destination immediately, including pending dialog results. A MIDI merge retains it.

Desktop Open returns UTF-8 project text, base64 MIDI bytes or zip bytes. After reopening a single JSON file, the first Quick Save asks where to save MIDI. A name from the project can suggest a filename but cannot authorize an overwrite. Cancelling leaves Quick Save in JSON-only mode. Only a successful MIDI save beside the JSON records the actual companion basename. Files in separate directories retain their selected destinations for the current session only.

데스크톱 앱의 화면은 사용자가 대화상자에서 고른 폴더 밖을 읽거나 쓸 수 없고, 노래 폴더에서는 `project.json`, `song.mid`, `audio/<이름>`만 다룬다. 링크를 따라 밖에 쓰지 않는다.

## Collaboration

방을 열거나 참여한 동안에는 호스트와 참여자 모두 프로젝트 열기(폴더, JSON, ZIP)와 MIDI로 새 프로젝트 시작을 사용할 수 없다. 기존 곡에 MIDI를 추가하거나 저장하고 내보내는 작업은 계속 가능하다. 저장 규칙은 방 밖과 같다. 방에서는 소리 파일을 보내지 않으므로 참여자에게는 빠진 소리로 표시된다.

- Input — 두 사용자가 함께 편집하는 곡과 로컬 MIDI 파일
- Steps — 참여자가 MIDI를 불러와 새 트랙에 추가한다.
- Result — 양쪽의 기존 곡이 유지되고 추가한 트랙과 파트가 공유된다.

[Design](../../design/app/30-project-save-load-specification.md#collaboration) · [Tests](../../testing/test-cases/app/30-project-save-load-specification.md#collaboration)

## Desktop Save Destinations

Electron에서 파일 덮어쓰기는 이번 실행에서 사용자가 열기 또는 MIDI 저장 대화상자로 고른 경로에만 허용한다. 열기 뒤의 빠른 저장과 파생 MIDI 대상의 저장은 그대로 동작한다.

## Composition Keys In The Save Dialog

한글이나 일본어 조합을 확정하는 Enter와 Escape는 저장하거나 대화상자를 닫지 않는다.

- Input: 조합 중인 파일 이름
- Steps: Enter로 글자를 확정한다.
- Result: 대화상자가 열린 채 유지된다.

[Design](../../design/app/30-project-save-load-specification.md#composition-keys-in-the-save-dialog) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#composition-keys-in-the-save-dialog)

## File Menu During MIDI Import

MIDI 불러오기 방식을 묻는 대화상자가 열리면 File 메뉴는 닫힌다.

- Input: 파트가 있는 프로젝트와 네이티브 MIDI 파일
- Steps: Load MIDI를 선택한다.
- Result: 대화상자가 열리고 메뉴는 닫힌다.

[Design](../../design/app/30-project-save-load-specification.md#file-menu-during-midi-import) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#file-menu-during-midi-import)

## Latest File Wins

파일을 읽는 동안 다른 파일을 고르면 나중에 고른 파일만 적용한다.

- Input: 읽기가 느린 파일과 그 뒤에 고른 파일
- Steps: 두 파일을 차례로 연다.
- Result: 나중 파일의 내용이 남는다.

[Design](../../design/app/30-project-save-load-specification.md#latest-file-wins) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#latest-file-wins)

## Undo A Merged Import

현재 프로젝트에 합친 MIDI의 클립은 파트 실행 취소 한 번으로 모두 사라진다. 새 트랙은 남는다.

- Input: 클립이 여러 개인 MIDI 파일
- Steps: 현재 프로젝트에 합치고 실행 취소한다.
- Result: 합친 클립이 모두 사라진다.

[Design](../../design/app/30-project-save-load-specification.md#undo-a-merged-import) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#undo-a-merged-import)

## Project Replacement Event

프로젝트를 교체하면 파트 수와 관계없이 열린 화면이 새 내용을 다시 읽는다. 열린 MIDI 에디터는 같은 ID의 파트가 있으면 새 노트를 보여 주고 이전 선택을 비우며, 파트가 없으면 닫힌다.

- Input: 노트 두 개를 선택한 채 열린 MIDI 에디터
- Steps: 같은 파트 ID를 가진 다른 파일을 연 뒤 Delete를 누르고, 그 파트가 없는 파일을 연다.
- Result: 새 노트는 지워지지 않고, 두 번째 파일에서는 에디터가 닫힌다.

[Design](../../design/app/30-project-save-load-specification.md#project-replacement-event) · [Test cases](../../testing/test-cases/app/30-project-save-load-specification.md#project-replacement-event)

## Recovery Copy

저장하지 않은 편집은 이 기기의 이 브라우저에 복구 사본으로 남고, 저장이 성공하면 지워진다. 파일 저장을 대신하지 않는다. 자세한 동작은 [Project Recovery](70-project-recovery.md)를 따른다.
