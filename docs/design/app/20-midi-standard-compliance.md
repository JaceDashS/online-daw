# MIDI Track Bounds

[MidiExporter.ts](../../../src/core/midi/MidiExporter.ts)의 `exportProjectToMidiFile`은 프로젝트를 `exportProjectToSmf`로 변환해 `encodeSmfToBinary`로 직렬화한다. 음악 트랙과 지휘 트랙은 각각 이벤트의 절대 tick을 순회해 EndOfTrack 위치를 구한다. 이벤트가 없으면 0을 사용한다.

[MidiParser.ts](../../../src/core/midi/MidiParser.ts)의 `importMidiFileToProject`는 바이트를 `parseSmfFromBinary`로 읽고 `importSmfToProject`로 복원한다. `convertTrackToParts`는 음표의 시작과 끝, 컨트롤 변경 시각을 순회해 가장 이른 시작과 가장 늦은 끝을 찾는다. 두 종류 모두 없으면 파트를 만들지 않는다. 이 경계 계산은 이벤트 수와 관계없이 일정한 추가 공간을 쓴다.

```mermaid
flowchart LR
    A[Project] --> B[Find each track end]
    B --> C[SMF bytes]
    C --> D[Find part bounds]
    D --> E[Project with relative ticks]
```

## Round Trip

- Input: 10 tick 음표 150,000개가 tick 0부터 이어지는 프로젝트
- Steps: MIDI 바이트로 저장하고 같은 바이트를 읽는다.
- Result: 출력 프로젝트의 파트는 tick 0에서 시작하고 길이는 1,500,000 tick이다.

[Specification](../../specs/app/20-midi-standard-compliance.md#dense-midi-tracks) · [Architecture](../../architecture/20-data-flow.md) · [Test cases](../../testing/test-cases/app/20-midi-standard-compliance.md)

# Channel State

- Input: SMF 바이트 (불러오기), 프로젝트 (내보내기와 재생)
- Output: 트랙의 `volume`·`pan`·`midiProgram`·`midiMix`, 파트의 `controlChanges`·`pitchBends`, SMF 바이트, `NoteEvent.bend`

| 역할 | 코드 |
|---|---|
| 첫 음 전의 설정 분리 | [MidiParser.ts](../../../src/core/midi/MidiParser.ts) `extractChannelSetup` |
| 슬라이더·CC 대응과 저장 값 검사 | [channelSetup.ts](../../../src/core/midi/channelSetup.ts) |
| 채널 배정과 tick 0의 설정 메시지 | [gmExport.ts](../../../src/core/midi/gmExport.ts) `applyGmExportRouting` |
| 범위 내보내기의 상태 복원 | [MidiExporter.ts](../../../src/core/midi/MidiExporter.ts) `selectRangeStateEvents` |
| 벤드 읽기·이동·음정 곡선 | [pitchBend.ts](../../../src/domain/pitchBend.ts) |
| 음마다의 음정 변화 | [buildPlaybackEvents.ts](../../../src/core/audio/buildPlaybackEvents.ts) |
| detune 예약 | [AudioEngine.ts](../../../src/core/audio/AudioEngine.ts) `scheduleBend` |
| 악기 툴팁 | [describeMidiProgram.ts](../../../src/core/midi/describeMidiProgram.ts) |

설정으로 옮긴 CC는 파트에 남기지 않는다. 그래서 내보내기는 슬라이더만 보면 되고, 내보낸 파일을 다시 불러오면 같은 분리가 일어나 두 번째 내보내기의 바이트가 같다. `midiProgram`은 저장할 때의 `instrument`와 다르면 무시하므로, 필드를 모르는 이전 버전이 악기를 바꿔도 옛 음색이 나가지 않는다. 현재 버전은 악기를 고를 때 필드를 지우고, 실행 취소와 협업 전송은 악기와 음색을 한 값으로 다룬다.

벤드는 컨트롤 변경의 가짜 번호가 아니라 별도 필드다. 컨트롤러 번호가 127을 넘으면 이전 버전이 협업의 초기 상태를 거부하기 때문이다.

재생 스케줄러는 바꾸지 않았다. 각 음의 이벤트에 그 음 동안의 음정 변화를 담고, 예약할 때 소스의 `detune`에 `setValueAtTime`으로 올린다. 음의 재사용 키에 이 값이 들어가므로, 재생 중 편집은 아직 시작하지 않은 음을 다시 예약한다.

```mermaid
flowchart LR
    A[SMF] --> B{Before first note}
    B -- Setup --> C[Track settings]
    B -- Later --> D[Part events]
    C --> E[Export setup at tick 0]
    D --> E
    D --> F[Note events with bend]
    F --> G[Source detune]
```

파일은 첫 음을 기준으로 설정과 나머지로 나뉘고, 내보낼 때 다시 합쳐진다. 벤드는 음의 이벤트를 거쳐 소스의 detune이 된다.

## Channel State Scenario

- Input: CC7=90 다음에 첫 음이 있고 음 중간에 벤드 값 10241이 있는 채널
- Steps: 불러오면 볼륨이 90/120이 되고 CC7은 파트에서 빠진다. 재생 이벤트는 음 시작의 0 cent와 벤드 시각의 약 50 cent를 담는다.
- Result: 소스의 detune이 벤드 시각에 바뀌고, 내보낸 파일은 tick 0의 CC7=90과 같은 벤드를 가진다.

[Specification](../../specs/app/20-midi-standard-compliance.md) · [Architecture](../../architecture/20-data-flow.md) · [Test cases](../../testing/test-cases/app/20-midi-standard-compliance.md)

