# Instruments

- Input: 트랙의 `instrument` ID, MIDI 음 번호, velocity, 시작 시각, 남은 길이, 이미 지나간 길이, 가져온 SMF의 program
- Output: 트랙 게인에 연결한 음, 가져온 트랙의 악기 ID, 내보내는 Program Change
- Code: [instruments.ts](../../../src/core/audio/instruments.ts), [synthVoice.ts](../../../src/core/audio/synthVoice.ts) `startSynthVoice`, [AudioEngine.ts](../../../src/core/audio/AudioEngine.ts), [MidiParser.ts](../../../src/core/midi/MidiParser.ts) `inferTrackInstrument`, [gmExport.ts](../../../src/core/midi/gmExport.ts), [TrackList.tsx](../../../src/components/TrackList/TrackList.tsx)
- Spec: [Instruments](../../specs/audio/50-instruments.md)
- Architecture: [Overview](../../architecture/10-overview.md)
- Test cases: [Instrument Scenarios](../../testing/test-cases/audio/50-instruments.md)

## Instrument Table

`instruments.ts`의 표 하나가 ID, 이름, 묶음, 합성 설정(`preset`), 내보낼 GM program, 가져올 GM program 범위를 가진다. 악기를 더할 때는 항목 하나를 추가한다. 선택 상자, 재생, MIDI 가져오기와 내보내기가 모두 이 표를 읽는다.

- `getInstrument`는 표에 있는 ID만 돌려준다.
- `resolveInstrument`는 실제로 소리 낼 악기다. 모르는 ID는 Piano, `audio`는 undefined다.
- `instrumentForGmProgram`은 범위에 없는 program을 Piano로 읽는다. 한 트랙의 program이 여럿이어도 모두 같은 악기가 되면 그 악기를 쓰고, 다르거나 타악기와 섞이면 Piano다.

## Voice Graph

```mermaid
flowchart LR
    O[Oscillators] --> F[Lowpass]
    M[FM modulator] --> O
    L[Vibrato LFO] --> O
    F --> E[Envelope gain]
    N[Noise and bandpass] --> E
    E --> R[Release gain]
    R --> I[Interrupt gain] --> T[Track gain]
```

발진기는 저역 통과 필터, 음량 envelope, 릴리스 게인, 중단 게인을 차례로 지나 트랙 게인으로 간다. FM 변조기는 반송파의 주파수를, 비브라토 LFO는 첫 발진기의 detune을 흔들고, 소음은 envelope 게인에 더해진다.

- 배음 합성은 `PeriodicWave`를 컨텍스트마다 한 번 만들어 재사용한다. Choir는 공명 대역이 고정되도록 음마다 만든다. 사인 항만 쓰므로 파형이 0에서 시작한다.
- FM 변조 깊이는 높은 음에서 측파대가 나이퀴스트를 넘지 않게 줄인다.
- 감쇠 악기는 `setTargetAtTime`으로 줄이고, 끝이 정해진 음은 그 시각의 값을 계산해 거기서 릴리스한다. `elapsed`가 있으면 그만큼 감쇠한 값에서 시작하고 타현 소음은 내지 않는다.
- 피치 벤드는 `pitched`(발진기와 FM 변조기)의 detune에 올린다. `sources`는 LFO와 소음까지 포함해 정지와 정리에 쓴다.
- 건반을 떼면 값이 늘 1인 릴리스 게인을 `hold`부터 램프한다. envelope를 직접 램프하면 마지막 예약 시각부터 보간해 음량이 튄다. Bass, Pad, Lead는 소리를 그대로 두기 위해 `releaseOnEnvelope`로 이전 방식을 쓴다.

## Scenario

- Input: Acoustic Guitar 트랙의 2초 음을 0.7초 지점부터 재생한다. 벤드는 +200 cent다.
- Steps: `resolveInstrument` → `startSynthVoice(..., duration 1.3, elapsed 0.7)` → `pitched`의 detune에 200을 예약한다.
- Result: 두 반음 높은 음이 0.7초만큼 감쇠한 크기로 시작하고 1.3초 뒤 릴리스한다. 피크 소음은 나지 않는다.
