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
