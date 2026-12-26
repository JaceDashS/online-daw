# MIDI 표준 준수 스펙

**Document Version**: 1.0  
**Software Version**: 0.1.0  
**Last Updated**: 2026-11-03

---

## 개요

이 문서는 Online DAW 프로젝트의 MIDI 표준 준수 사양을 정의합니다. 프로젝트는 **음악 제작 중심**으로 설계되었으며, 영상 동기화 기능은 지원하지 않습니다.

**평가 기준**: Standard MIDI File (SMF) Format 0/1, MIDI 1.0 Specification

**Document Version**: 1.0  
**Software Version**: 0.1.0  
**Last Updated**: 2026-01-14

---

## 1. Time Division (시간 단위)

### 1.1 지원 방식: PPQN (Pulses Per Quarter Note)

프로젝트는 **PPQN (Pulses Per Quarter Note)** 방식만 지원합니다.

- **기본값**: 480 PPQN (4분음표 1개 = 480 tick)
- **용도**: 음악적 시간 표현 (BPM, 박자표와 직접 연관)
- **저장 위치**:
  - JSON 프로젝트: `timing.ppqn`
  - MIDI 파일: SMF 헤더의 `timeDivision` 필드

### 1.1.1 구현 권장사항: PPQN 가변 지원

PPQN은 항상 "4분음표 기준"이며, 박자 단위(예: 4/8) 변경은 박자당 tick 수만 바뀝니다. 따라서 다음 규칙을 적용합니다.

- ✅ **구현 완료**: UI/퀀타이즈/스냅은 `timing.ppqn`을 사용하고 480 상수는 기본값으로만 사용
  - `MeasureRuler.tsx`, `MidiEditor.tsx`, `EventDisplay.tsx`에서 `getPpqn(getProject())` 사용
  - 모든 퀀타이즈 계산이 프로젝트의 실제 PPQN 값을 반영
- 박자/마디 tick 계산:
  - `ticksPerBeat = ppqn * 4 / beatUnit`
  - `ticksPerMeasure = ppqn * num * 4 / den`
- Tempo는 MPQN(quarter note) 기준이므로, 4분→8분으로 "박자 단위만" 바꿀 때 체감 속도 유지가 필요하면 BPM을 2배로 조정
- Tick↔초 변환은 박자표 분모와 무관합니다 (구현: `src/domain/timing/timingConversions.ts`)
  - 초당 tick = `ppqn * 1,000,000 / mpqn` (템포 구간별)
  - 분모(`beatUnit`)는 마디·박 배치(`ticksPerBeat`, `ticksPerMeasure`, 룰러, 그리드, 메트로놈 박)에만 사용
  - 룰러·그리드의 박 길이(초) = `(60 / bpm) * (4 / beatUnit)`
  - 메트로놈 박 길이도 같은 식을 사용하며, 템포가 바뀌면 템포맵의 각 구간에 맞춰 클릭 (`src/core/audio/Metronome.ts`)
  - 예: 6/8 @120 BPM → 4분음표 480 tick = 0.5초, 8분음표 박 = 0.25초, 한 마디(1440 tick) = 1.5초
  - 시나리오: [Meter Independent Timing](../../testing/test-cases/timing/10-meter-independent-timing.md)
- 비정상 PPQN 처리:
  - Import 시에는 SMF 헤더 값을 그대로 사용 (명시적 검증 없음)
  - Export 시 `timeDivision`을 1..0x7FFF 범위로 클램프

### 1.2 미지원: SMPTE Time Division

**SMPTE (Society of Motion Picture and Television Engineers)** 방식은 지원하지 않습니다.

**이유:**
- 프로젝트는 **음악 제작 전용**으로 설계됨
- 영상 동기화 기능이 필요하지 않음
- 일반적인 MIDI 파일은 대부분 PPQN 사용

**영향:**
- SMPTE 포맷 MIDI 파일을 열면 에러 발생
- 영화/방송용 MIDI 파일은 처리 불가능
- 일반 음악 제작에는 문제 없음

**기술적 세부사항:**
```typescript
// src/core/midi/MidiParser.ts
if (isSmpte) {
  throw new Error(
    `SMPTE timeDivision is not supported. ` +
    `Only PPQN (Pulses Per Quarter Note) format is supported.`
  );
}
```

---

## 2. 지원하는 MIDI 표준 기능

```mermaid
graph TB
    A[MIDI 이벤트] --> B[Note Events]
    A --> C[Meta Events]
    A --> D[Channel Events]
    A --> E[System Events]
    
    B --> B1[✅ 완전 지원]
    B1 --> B1a[Note On/Off 쌍]
    B1 --> B1b[MIDI 채널 0-15]
    B1 --> B1c[Velocity 0-127]
    B1 --> B1d[중첩 노트 처리]
    
    C --> C1[✅ 부분 지원]
    C1 --> C1a[Set Tempo]
    C1 --> C1b[Time Signature]
    C1 --> C1c[Track Name]
    C1 --> C1d[End of Track]
    
    C --> C2[❌ 미지원]
    C2 --> C2a[Key Signature]
    C2 --> C2b[Lyrics]
    C2 --> C2c[Marker]
    
    D --> D1[⚠️ 부분 지원]
    D1 --> D1a[✅ Control Change]
    D1 --> D1b[⚠️ Program Change<br/>첫 음 전]
    D1 --> D1c[✅ Pitch Bend]
    
    E --> E1[❌ 미지원]
    
    style B1 fill:#c8e6c9
    style C1 fill:#fff9c4
    style C2 fill:#ffcdd2
    style D1 fill:#ffcdd2
    style E1 fill:#ffcdd2
```

### 2.1 Note Events (노트 이벤트)

✅ **완전 지원**

- **Note On/Note Off 이벤트 쌍**
  - SMF 표준 준수: NoteOn/NoteOff 쌍으로 노트 표현
  - NoteOn velocity=0을 NoteOff로 처리 (SMF 호환성)
- **MIDI 채널 (0-15)**
  - 노트별 채널 정보 보존
  - Import/Export 시 채널 정보 유지
- **Velocity (0-127)**
  - Note On velocity: 필수
  - Release velocity (Note Off): 선택적 지원
- **중첩 노트 처리**
  - 동일 채널/피치의 중첩 노트 지원
  - FIFO (First In, First Out) 방식으로 매칭

### 2.2 Meta Events (메타 이벤트)

✅ **부분 지원** (의도적으로 제한)

프로젝트는 **음악 편집에 필수적인 메타 이벤트만 지원**하며, 가사, 마커, 조표 등은 현재 버전에서 지원하지 않습니다.

#### 2.2.1 지원하는 메타 이벤트

**완전 지원 (4개):**
- `Set Tempo` (0x51): 템포 변경
- `Time Signature` (0x58): 박자표 변경
- `Track Name` (0x03): 트랙 이름
- `End of Track` (0x2F): 트랙 종료 마커

#### 2.2.2 미지원 메타 이벤트

##### Key Signature (0x59) - 조표

**기능:**
- 조표 정보 (예: C Major, A Minor, F# Major)
- 데이터: 조(key), 마이너/메이저 여부
- 용도:
  - 악보 표시 시 샤프/플랫 표기
  - 음악 이론 분석
  - 악기 연주 가이드

**현재 상태:**
- Import 시 무시됨 (데이터 손실)
- Export 시 내보내지 않음

**영향 예시:**
```
원본 MIDI 파일:
Tick 0:    Key Signature (Key: 2 sharps, Major = G Major)
Tick 480:  NoteOn (G4)

Import 후:
- 노트는 보존됨
- 조표 정보는 사라짐
- 악보 표시 시 조표가 없을 수 있음
```

##### Lyrics (0x05) - 가사

**기능:**
- 가사 텍스트 정보
- 노트와 시간 동기화
- 용도:
  - 가사 표시
  - 카라오케
  - 보컬 트랙 가이드

**현재 상태:**
- Import 시 무시됨 (데이터 손실)
- Export 시 내보내지 않음

**영향 예시:**
```
원본 MIDI 파일:
Tick 0:    NoteOn (C4)
Tick 100:  Lyrics ("Hello")
Tick 480:  NoteOn (E4)
Tick 580:  Lyrics ("World")
Tick 960:  NoteOff (C4)

Import 후:
- 노트는 보존됨
- 가사 정보는 사라짐
- 가사 표시 불가능
```

##### Marker (0x06) - 마커

**기능:**
- 타임라인 마커/북마크
- 텍스트 라벨 (예: "Verse 1", "Chorus", "Bridge")
- 용도:
  - 섹션 구분
  - 편집 참조점
  - 프로젝트 구조 표시

**현재 상태:**
- Import 시 무시됨 (데이터 손실)
- Export 시 내보내지 않음

**영향 예시:**
```
원본 MIDI 파일:
Tick 0:    Marker ("Intro")
Tick 1920: Marker ("Verse 1")
Tick 7680: Marker ("Chorus")
Tick 11520: Marker ("Verse 2")

Import 후:
- 노트는 보존됨
- 마커 정보는 사라짐
- 섹션 구분 정보 손실
```

##### Cue Point (0x07) - 큐 포인트

**기능:**
- 큐 포인트/트리거 포인트
- 텍스트 라벨
- 용도:
  - 오디오/비디오 동기화
  - 이벤트 트리거
  - 프로덕션 마커

**현재 상태:**
- Import 시 무시됨 (데이터 손실)
- Export 시 내보내지 않음

##### 기타 메타 이벤트

**미지원 예시:**
- Sequence/Track Name (0x03은 Track Name만 지원, Sequence Name은 별도)
- Instrument Name (0x04)
- Copyright Notice (0x02)
- Text Event (0x01)
- Sequencer-Specific (0x7F)
- 기타 표준/비표준 메타 이벤트

**코드 위치:**
```typescript
// src/core/midi/MidiParser.ts (157-175줄)
// 지원하는 4개만 처리, 나머지는 무시됨
```

#### 2.2.3 설계 결정

**의도적으로 제한하는 이유:**
1. **음악 편집 중심**: 템포, 박자표, 트랙 이름 등 핵심 정보만 지원
2. **복잡도 관리**: 가사, 마커 등은 UI/UX 복잡도 증가
3. **현재 버전 범위**: 현재 버전에서는 포함하지 않음
4. **기본 편집에 충분**: Note 편집 중심으로는 지원 4개로 충분

**영향 요약:**
- 기본적인 Note 편집에는 문제 없음
- 가사, 마커, 조표 등이 중요한 MIDI 파일에서는 정보 손실 발생
- Import 후 Export 시 원본과 달라질 수 있음

### 2.3 Tempo & Time Signature Map

✅ **완전 지원** (템포맵 기반 변환 개선 완료)

```mermaid
graph LR
    A[Project.timing] --> B[Tempo Map]
    A --> C[Time Signature Map]
    A --> D[PPQN]
    
    B --> B1[Set Tempo 이벤트<br/>시퀀스]
    B1 --> B2[초 ↔ Tick<br/>변환]
    
    C --> C1[Time Signature<br/>이벤트 시퀀스]
    C1 --> C2[Tick ↔ Measure<br/>변환]
    
    D --> D1[480 기본값]
    D1 --> D2[프로젝트별<br/>설정 가능]
    
    A --> E[SMF Export]
    E --> E1[Set Tempo<br/>메타 이벤트]
    E --> E2[Time Signature<br/>메타 이벤트]
    
    style A fill:#e1f5ff
    style B fill:#c8e6c9
    style C fill:#c8e6c9
    style D fill:#fff9c4
```

- **Tempo Map**: 템포 변경 이벤트 시퀀스
- **Time Signature Map**: 박자표 변경 이벤트 시퀀스
- **SSOT (Single Source of Truth)**: `Project.timing` 필드
- **JSON 저장**: `timing.tempoMap`, `timing.timeSigMap`
- **MIDI Export**: Set Tempo, Time Signature 메타 이벤트로 변환
- **초↔Tick 변환**: 템포맵 기반으로 변속(tempo change) 정확히 처리
  - `ticksToSeconds()`: 템포맵 전체를 사용하여 각 구간별 계산
  - `secondsToTicks()`: 템포맵 전체를 사용하여 각 구간별 계산
  - 변속이 있는 MIDI 파일도 정확한 시간 계산 보장
  - 박자표 분모는 변환에 영향을 주지 않음 (`timeSignature` 인자는 호환용으로만 유지)

---

## 3. Channel Events and Unsupported Features

### 3.1 Channel Events (채널 이벤트)

다른 프로그램의 MIDI 파일을 불러와 다시 내보내면 보낸 쪽이 넣은 값이 남고, 재생은 우리 엔진이 쓸 수 있는 것을 씁니다.

| 메시지 | 불러오기 | 재생 | 내보내기 |
|---|---|---|---|
| Program Change (첫 음 전) | 트랙의 `midiProgram` | 반영하지 않음 (우리 악기로 재생) | 악기를 바꾸지 않았으면 원래 번호 |
| Bank Select CC0·CC32 (그 Program Change 전) | 트랙의 `midiProgram` | 반영하지 않음 | Program Change 앞에 씀 |
| Program Change (곡 중간) | 보존하지 않음 | 반영하지 않음 | 쓰지 않음 |
| CC7·CC10 (첫 음 전 또는 같은 tick) | 트랙의 볼륨·패닝 | 슬라이더로 반영 | 슬라이더 값을 tick 0에 씀 |
| CC7·CC10 (곡 중간) | 파트의 이벤트 | 반영하지 않음 | 그대로 |
| CC11·CC1·그 밖의 CC | 파트의 이벤트 | CC64만 반영 | 그대로 |
| Pitch Bend | 파트의 `pitchBends` (14비트 값과 채널) | 반영 | 그대로 |
| Channel·Polyphonic Aftertouch | 버림 | 반영하지 않음 | 쓰지 않음 |

#### 3.1.1 Program

- 악기는 program에 가장 가까운 것을 고르고([Instrument List](../audio/50-instruments.md#instrument-list)), 채널 10은 드럼입니다. 맞는 악기가 없거나 서로 다른 악기의 음색이 섞인 트랙은 피아노입니다. 원래 번호와 bank는 채널마다 따로 보관합니다.
- 악기 선택 칸의 툴팁이 General MIDI 이름을 알려 줍니다. 예: 바이올린은 여기서 Strings로 들리지만 파일에는 바이올린으로 남습니다.
- 사용자가 다른 악기를 고르면 program과 bank를 버리고 [Instrument List](../audio/50-instruments.md#instrument-list)에 있는 그 악기의 기본 번호를 씁니다. 원래 악기를 다시 골라도 돌아오지 않으며, 실행 취소로는 돌아옵니다.
- 음색이 없는 트랙은 악기의 기본 번호를 씁니다.

#### 3.1.2 Volume and Pan

- CC7 값은 믹서 페이더 위치와 같습니다. `volume = CC7 / 120`, `CC7 = round(volume × 120)`이며 0~127 전체가 왕복해도 그대로입니다. 기본값 100은 0 dB입니다. 121~127은 값을 보존하지만 120과 같은 크기로 들립니다. 다른 신시사이저의 CC7 감쇠 곡선과 dB가 같지는 않습니다.
- CC10은 64가 중앙입니다. `pan = (CC10 − 64) / 64` (64 미만) 또는 `/ 63` (64 이상)이고, 내보낼 때 거꾸로 계산합니다.
- 첫 음 전에 CC7이나 CC10이 여러 번 있으면 마지막 값(첫 음에서 실제로 걸려 있는 값)을 씁니다. 앞의 값은 버려 슬라이더를 되돌리지 않게 합니다.
- 첫 음에서 CC7이 0이고 뒤에서 커지면(페이드인) 슬라이더에는 그 채널의 가장 큰 CC7을 씁니다. 곡 중간의 CC7은 재생하지 않으므로 0을 쓰면 트랙이 끝까지 들리지 않습니다. 0은 이벤트로 남아 내보낸 파일에서는 그대로 페이드인합니다.
- 음이 있는 채널마다 내보낼 때 CC7과 CC10을 항상 tick 0에 씁니다.
- 한 트랙의 채널마다 값이 다르면(Format 0 파일 등) 슬라이더는 먼저 소리 나는 채널을 따르고, 채널별 원래 값은 `midiMix`에 보관해 그 슬라이더를 움직이기 전까지 그대로 내보냅니다.
- 곡 중간의 CC7·CC10은 내보내기용으로만 보관합니다. 재생에는 들리지 않으며, 다른 프로그램에서는 그 시점부터 슬라이더 값 대신 적용됩니다.

#### 3.1.3 Pitch Bend

- 14비트 값(0~16383, 중앙 8192)과 채널을 파트에 보관합니다.
- 재생은 같은 트랙·채널의 음에 적용하며, 울리는 중인 음도 따라갑니다. 범위는 기본 ±2반음이고 파일이 RPN 0(CC101=0, CC100=0, CC6 반음, CC38 cent)을 정하면 따릅니다.
- 재생 중에 파트를 옮기는 등 벤드를 바꾸면 아직 시작하지 않은 음부터 반영합니다.
- MIDI 건반의 피치 벤드는 녹음하지도 들려주지도 않습니다. 피치 벤드를 편집하는 화면은 없습니다.

#### 3.1.4 Editing Range Export and Rooms

- 파트를 옮기거나 자르고, 나누고, 합치고, 복제·붙여넣기 하거나 박자를 바꾸면 벤드도 컨트롤 변경처럼 함께 움직입니다. 벤드가 걸린 곳에서 파트를 나누면 첫 파트 끝에서 중앙으로 돌리고 둘째 파트 처음에 다시 겁니다.
- 범위 내보내기는 범위 시작에 걸려 있는 벤드와 CC1·CC7·CC10·CC11·CC64 값을 범위 시작에 다시 넣고, 내보낸 음이 끝날 때까지의 변화와 해제를 함께 씁니다. 범위 앞의 RPN은 원래 위치에 남깁니다.
- `midiProgram`, `midiMix`, `pitchBends`는 선택 필드입니다. 없는 예전 프로젝트는 그대로 열리고, 손상되었거나 알 수 없는 값은 무시합니다.
- 협업 방에는 세 필드가 함께 전달됩니다. 이 필드를 모르는 이전 버전은 무시하고 동작하지만, 그 버전에서 나누거나 합친 파트의 벤드와 그 버전이 호스트인 방의 음색은 남지 않을 수 있습니다.
- GM 드럼 채널(10)은 하나이므로 드럼 트랙이 둘 이상이면 CC7·CC10이 그 채널을 공유합니다. 빈 채널이 없을 때도 같습니다.

#### 3.1.5 Scenario

- Input: 채널 3에 bank 1/3, program 40(Violin), CC7=90, CC10=20이 있고 음 사이에 피치 벤드가 있는 파일
- Steps: 불러와 재생한 뒤 다시 내보낸다.
- Result: 볼륨 페이더는 90, 패닝은 L69이고 Strings로 들리며 벤드가 들린다. 내보낸 파일의 bank, program, CC7, CC10, 벤드는 원본과 같다.

### 3.2 System Events (시스템 이벤트)

❌ **의도적으로 미지원** (현재 버전에서 포함하지 않음)

- System Exclusive (SysEx)
- System Common Messages
- System Real-Time Messages

**설계 결정:**
일반적인 음악 제작에서는 필요하지 않으며, 현재 버전에서는 지원하지 않습니다.

### 3.3 영상 동기화 기능

❌ **의도적으로 미지원**

- SMPTE Time Division
- MTC (MIDI Time Code)
- 영상 프레임 동기화

**설계 철학:**
프로젝트는 **순수 음악 제작 도구**로 설계되었으며, 영상 동기화 기능은 포함하지 않습니다.

---

## 4. 데이터 모델

### 4.1 Tick 기반 설계

```mermaid
graph TB
    A[Project] --> B[Timing]
    A --> C[Tracks]
    A --> D[MidiParts]
    
    B --> B1[PPQN: 480]
    B --> B2[Tempo Map]
    B --> B3[Time Signature Map]
    
    D --> D1[MidiPart]
    D1 --> D1a[startTick<br/>절대 위치]
    D1 --> D1b[durationTicks<br/>길이]
    D1 --> D1c[notes: MidiNote[]]
    
    D1c --> E[MidiNote]
    E --> E1[note: 0-127]
    E --> E2[velocity: 0-127]
    E --> E3[channel?: 0-15]
    E --> E4[startTick<br/>절대 위치]
    E --> E5[durationTicks<br/>길이]
    
    F[UI 표기] --> F1[Measure/Bar<br/>파생 개념]
    F1 -.변환.-> D1a
    F1 -.변환.-> E4
    
    G[SMF Import/Export] --> G1[Delta-time<br/>변환]
    G1 -.변환.-> D1a
    G1 -.변환.-> E4
    
    style A fill:#e1f5ff
    style B fill:#c8e6c9
    style D fill:#fff9c4
    style E fill:#ffebee
    style F fill:#f3e5f5
    style G fill:#e8eaf6
```

**핵심 원칙:**
- 모든 시간 표현은 **절대 Tick** 기반
- Measure/Bar는 UI 표기용 (파생 개념)
- SMF Import/Export 시에만 delta-time 변환

**데이터 구조:**
```typescript
interface MidiNote {
  note: number;              // 0-127
  velocity: number;          // 0-127
  channel?: number;          // 0-15 (SMF 표준 준수)
  releaseVelocity?: number;   // NoteOff velocity (SMF 표준 준수)
  startTick: number;         // 절대 Tick 위치
  durationTicks: number;     // Tick 단위 길이
}

interface MidiControlChange {
  tick: number;              // 절대 Tick 위치
  controller: number;        // 0-127
  value: number;             // 0-127
  channel?: number;          // 0-15 (SMF 표준 준수)
}

interface MidiPart {
  id: string;
  trackId: string;
  startTick: number;         // 절대 Tick 위치
  durationTicks: number;     // Tick 단위 길이
  notes: MidiNote[];
  controlChanges?: MidiControlChange[];
}
```

### 4.2 Timing Map 구조

```mermaid
erDiagram
    MidiProjectTiming ||--o{ TempoEvent : contains
    MidiProjectTiming ||--o{ TimeSigEvent : contains
    MidiProjectTiming {
        number ppqn
    }
    TempoEvent {
        number tick
        number mpqn
    }
    TimeSigEvent {
        number tick
        number num
        number den
    }
    Project ||--|| MidiProjectTiming : has
```

```typescript
interface MidiProjectTiming {
  ppqn: number;              // PPQN (기본값: 480)
  tempoMap: TempoEvent[];    // 템포 변경 이벤트 시퀀스
  timeSigMap: TimeSigEvent[]; // 박자표 변경 이벤트 시퀀스
}
```

---

## 5. 파일 포맷

### 5.1 JSON 프로젝트 파일

**구조:**
```json
{
  "version": 2,
  "timing": {
    "ppqn": 480,
    "tempoMap": [
      { "tick": 0, "mpqn": 500000 }
    ],
    "timeSigMap": [
      { "tick": 0, "num": 4, "den": 4 }
    ]
  },
  "tracks": [...],
  "midiParts": [...]
}
```

**특징:**
- `timing.ppqn`: PPQN 값 저장
- 레거시 호환: `bpm`, `timeSignature` 필드는 과거 파일에 존재할 수 있으며 `timing`이 없을 때만 사용됨 (현재 저장 시에는 별도로 추가하지 않음)

### 5.2 MIDI 파일 (.mid)

**SMF 구조:**
```
[MThd] (헤더)
  - Format: 0 또는 1 (Format 0: 단일 트랙, Format 1: 멀티 트랙)
  - Tracks: 트랙 개수
  - Time Division: PPQN 값 (예: 480)

[MTrk] (트랙 1)
  - Delta-time 이벤트 스트림
  - NoteOn/NoteOff 이벤트
  - Set Tempo, Time Signature 메타 이벤트

[MTrk] (트랙 2) - Format 1인 경우
  ...
```

**특징:**
- ✅ **Format 0 지원**: 단일 트랙 MIDI 파일 Import 가능
- ✅ **Format 1 지원**: 멀티 트랙 MIDI 파일 Import 가능
- Time Division은 항상 PPQN 형식으로 저장
- SMPTE 형식은 지원하지 않음

---

## 6. Import/Export 규칙

### 6.1 SMF Import

**지원 형식:**
- ✅ **Format 0**: 단일 트랙 MIDI 파일
- ✅ **Format 1**: 멀티 트랙 MIDI 파일
- ❌ **Format 2**: 미지원 (다중 시퀀스)

**처리 순서:**
1. SMF 헤더 파싱 (Format, Time Division 확인)
2. Format 2이면 에러 발생 (미지원)
3. SMPTE 형식이면 에러 발생
4. PPQN 형식이면 `timing.ppqn`에 저장
5. 트랙별 이벤트 파싱 (Format 0은 단일 트랙, Format 1은 멀티 트랙)
6. NoteOn/NoteOff 쌍을 노트로 변환 (FIFO 방식). Note Off가 없는 음은 트랙 끝에서 닫음
7. Tempo/Time Signature 메타 이벤트를 Map으로 변환
8. 첫 음 전의 program·bank·CC7·CC10은 트랙 설정으로 옮기고, 나머지 Control Change와 Pitch Bend는 파트에 저장
9. 미지원 이벤트는 무시 (단, **트랙 파싱 정합을 위해 이벤트 바이트는 정확히 스킵**)

**손상되었거나 특이한 파일:**
- `MTrk`가 아닌 청크와 6바이트보다 긴 `MThd`의 나머지는 건너뜁니다.
- 중간에서 끊긴 트랙, 4바이트를 넘는 가변 길이 값, time division 0은 오류입니다.
- 트랙 길이가 파일보다 길어도 EndOfTrack이 있으면 불러옵니다.
- 템포 0과 박자표 분자 0(또는 128분음표보다 짧은 분모)인 메타 이벤트는 버립니다.

**파서 정합성 보장 (중요):**
- 미지원 Channel Events(예: CC/Program Change/Pitch Bend)가 섞여 있어도 **Note 이벤트 파싱이 깨지지 않음**
- SMF 내 SysEx 이벤트(0xF0/0xF7)는 길이(VLQ)를 읽어 안전하게 스킵함
- Running Status를 지원하며, 지원/미지원 이벤트가 섞여도 트랙 디싱크를 방지함

### 6.2 SMF Export

**처리 순서:**
1. Export는 항상 **Format 1**로 저장하며 Conductor Track(템포/타임시그니처 전용)을 포함
1. `timing.ppqn`을 SMF 헤더의 `timeDivision`으로 사용
2. 각 트랙의 MidiPart를 flatten하여 이벤트 스트림 생성
3. 노트를 NoteOn/NoteOff 이벤트 쌍으로 변환
4. Tempo/Time Signature Map을 메타 이벤트로 변환
5. Delta-time으로 변환하여 저장

**이벤트 정렬 규칙 (호환성/표준 친화):**
- 동일 tick에서 **Meta 이벤트(TrackName/Tempo/TimeSignature) → NoteOff → Control Change → Pitch Bend → NoteOn** 순으로 정렬
- 각 트랙의 tick 0에는 채널마다 CC0 → CC32 → Program Change → CC7 → CC10을 씁니다. 설정이 다른 트랙이 같은 채널을 쓰면 빈 채널로 옮깁니다.
- 목적: 동일 피치 재트리거 시 일부 플레이어의 stuck note 방지 + 메타 이벤트 적용 시점 명확화

**End of Track 처리 (호환성/정확도):**
- `End of Track` 메타 이벤트는 일반적으로 트랙의 마지막 tick에 위치시키며, 불필요한 길이 증가를 만들지 않습니다.

---

## 7. 표준 준수 점수

| 항목 | 점수 | 비고 |
|------|------|------|
| PPQN Time Division | 10/10 | 완전 지원 |
| SMPTE Time Division | 0/10 | 의도적으로 미지원 |
| Note Events | 10/10 | 완전 지원 (채널, velocity 포함) |
| Tempo/Time Signature | 10/10 | Map 기반 완전 지원 |
| Control Change | 8/10 | 파싱·Export 지원, 재생은 CC64와 시작의 CC7·CC10 |
| Program Change | 6/10 | 첫 음 전의 값만 보존, 음색은 우리 악기 |
| Pitch Bend | 9/10 | 보존·재생 지원, 건반 입력은 미지원 |
| Aftertouch | 0/10 | 미지원 |
| 기타 Meta Events | 2/10 | 의도적으로 제한 (현재 버전 미포함) |

**전체 평균**: 6.4/10

**해석:**
- **음악 제작 중심 기능**: 10/10 (완벽 지원)
- **고급 MIDI 기능**: 부분 지원
- **영상 동기화**: 0/10 (의도적으로 미지원)

---

## 8. 제한사항 요약

### 8.1 지원하지 않는 파일

- SMPTE Time Division을 사용하는 MIDI 파일
- 곡 중간의 음색 변경이나 Aftertouch가 중요한 MIDI 파일 (해당 정보 손실)
  - **주의**: 이러한 이벤트가 있는 파일도 Import는 가능하지만, 해당 정보는 손실됨

### 8.2 지원하는 파일

- 일반적인 음악 제작 MIDI 파일 (PPQN 기반)
- Note On/Off 이벤트 중심의 MIDI 파일
- Tempo/Time Signature 변경이 있는 MIDI 파일

### 8.3 설계 철학

1. **음악 제작 전용**: 영상 동기화 기능 제외
2. **표준 준수 우선**: 지원하는 기능은 SMF 표준에 정확히 준수
3. **데이터 보존**: 지원하는 기능의 데이터는 Import/Export 시 완벽히 보존
4. **명확한 제한**: 미지원 기능은 명확히 문서화

---

## 9. 참고 자료

- [Standard MIDI File Format Specification](https://www.midi.org/specifications-old/item/standard-midi-files-smf)
- [MIDI 1.0 Specification](https://www.midi.org/specifications-old/item/the-midi-1.0-specification)

---

## Dense MIDI Tracks

트랙의 이벤트 수가 JavaScript 함수의 인수 개수 한도를 넘어도 MIDI 저장과 불러오기가 가능해야 한다. 각 트랙의 EndOfTrack은 해당 트랙의 마지막 이벤트 시각을 따른다.

- Input: tick 0부터 10 tick 길이의 음표 150,000개가 공백 없이 이어지는 트랙
- Steps: MIDI 파일로 내보낸 뒤 다시 불러온다.
- Result: 모든 음표의 시작과 길이가 유지되고 마지막 음표와 트랙은 1,500,000 tick에 끝난다.
- [Design](../../design/app/20-midi-standard-compliance.md) · [Test cases](../../testing/test-cases/app/20-midi-standard-compliance.md)

## 10. 검증 (유닛테스트)

- `npm run test:unit`: 템포맵 기반 tick↔seconds 변환, 동일 tick 이벤트 순서 등 "표준 정합 핵심" 검증
- `npm run test:midi-all`: 기존 tick/마이그레이션/엣지 케이스 회귀 테스트

---

**작성일**: 2024  
**버전**: 1.0  
**상태**: 최종 스펙
