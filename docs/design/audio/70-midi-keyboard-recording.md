# MIDI Keyboard and Recording

- Input: Web MIDI 메시지와 `timeStamp`, 선택한 트랙, 재생 앵커와 반복 구간, 퀀타이즈·메트로놈 설정
- Output: 누른 만큼 울리는 트랙 음, 녹음한 노트와 CC64를 담은 파트, 실행 취소 한 단계
- Code: [midi-input](../../../src/core/midi-input/midiSession.ts)([midiInput.ts](../../../src/core/midi-input/midiInput.ts), [midiMessages.ts](../../../src/core/midi-input/midiMessages.ts), [livePlayer.ts](../../../src/core/midi-input/livePlayer.ts)), [recordingSession.ts](../../../src/core/recording/recordingSession.ts), [midiRecorder.ts](../../../src/core/recording/midiRecorder.ts), [noteTake.ts](../../../src/core/recording/noteTake.ts), [commitTake.ts](../../../src/core/recording/commitTake.ts), [AudioEngine.ts](../../../src/core/audio/AudioEngine.ts)의 `playLiveNote`, [PlaybackController.ts](../../../src/core/audio/PlaybackController.ts), [TransportControls.tsx](../../../src/components/Toolbar/TransportControls.tsx), [MidiInputControl.tsx](../../../src/components/Toolbar/MidiInputControl.tsx), [midiPermission.ts](../../../electron/midiPermission.ts)

## Message Path

메시지 처리 함수 안에서 바로 소리를 시작하고 그다음 녹음기에 넘긴다. React 렌더나 스케줄러 틱을 거치지 않는다.

```mermaid
flowchart LR
    A[MIDI message] --> B[LivePlayer]
    B --> C[AudioEngine playLiveNote]
    A --> D[MidiRecorder]
    D --> E[NoteTake]
    E --> F[commitTake]
```

`playLiveNote`는 재생과 같은 트랙 노드를 쓰므로 볼륨, 팬, 이펙트가 같다. 신시사이저는 길이가 정해지지 않은 보이스로 시작해 뗄 때 릴리스하고, 샘플은 캐시에 있을 때만 `currentTime`에 시작한다. 이 보이스는 `live`로 표시해 반복 구간의 `releaseAt`이 줄이지 않는다.

## Recording Source

`RecordingSession`은 시작, 예비 박, 끝만 알고 무엇을 녹음하는지는 `RecordingSource`(`unavailableReason`, `begin`, `finish`, `discard`)가 맡는다. 지금은 `MidiRecorder`가 유일한 구현이며, 소리 녹음은 이 인터페이스를 구현해 더한다.

## Time Conversion

들은 오디오 시각은 `currentTime - (performance.now() - timeStamp) - outputLatency`이다. `outputLatency`가 없으면 `baseLatency`를 쓴다. `PlaybackController.locateAudioTime`이 이 시각을 (회차, 곡의 초)로 바꾸고 템포맵으로 tick을 구한다. 일시정지와 정지는 앵커를 지우기 전에 `subscribeHalt`로 알려 녹음이 마지막 위치를 읽는다.

예비 박은 앵커의 시작 여유를 한 마디만큼 늘리고 그 구간에 메트로놈 클릭만 예약한다. 협업 상대에게 보내는 `play`는 예비 박이 끝난 뒤에 보낸다.

## Loop

`NoteTake`는 회차를 따로 세고 회차를 넘긴 음과 페달을 구간 끝에서 끊는다. 지나간 회차의 음은 `setRecordingOverlay`가 재생 이벤트에 더해 다음 회차부터 들린다. 이 임시 파트는 저장하지 않고 상대에게 보내지 않는다.

## Commit

녹음 중의 음은 프로젝트에 넣지 않고 화면 표시([RecordingClip.tsx](../../../src/components/EventDisplay/RecordingClip.tsx), [RecordingNotes.tsx](../../../src/components/MidiEditor/RecordingNotes.tsx))에만 쓴다. 끝날 때 `commitTake`가 `addMidiPart` 또는 `updateMidiPart` 한 번으로 넣어 방에 메시지 하나가 간다. 기존 파트에 더한 녹음은 파트 단위 실행 취소에 기록하며, 그 뒤에 노트를 고치지 않았다면 피아노 롤의 Ctrl+Z도 이 녹음을 먼저 되돌린다. 루프의 음이 파트 시작보다 앞이면 파트를 앞으로 늘이고 기존 노트와 CC를 옮긴다.

## Device Permission

브라우저의 `permissions.query`가 `granted`면 켤 때 조용히 연결한다. Electron은 묻지 않고도 `granted`이므로 한 번 연결한 적이 있을 때만 그렇게 한다.

Electron 39는 `sysex: false`로 요청해도 권한을 `midiSysex`로 묻는다. 그래서 핸들러는 `midi`와 `midiSysex`를 앱의 페이지에만 허용하고, 다른 권한은 핸들러가 없을 때처럼 허용한다. 앱 코드는 SysEx를 요청하지 않는다. 처리기는 마이크·출력 장치 판정([Audio Settings](80-audio-settings.md#desktop-permissions))과 함께 `restrictPermissions`에서 연결한다. 웹 배포의 CSP는 Web MIDI에 영향이 없고 저장소에 Permissions-Policy 설정은 없다.

## Scenario

- Input: 120 BPM, 출력 지연 40ms, 곡의 2.5초가 들릴 때 친 음
- Steps: 메시지 시각에서 지연을 빼고 tick으로 바꾼다.
- Result: 2400 tick에 기록한다. 지연을 빼지 않으면 약 38 tick 늦다.

[Specification](../../specs/audio/70-midi-keyboard-recording.md) · [Architecture](../playback/15-playback-architecture.md) · [Test cases](../../testing/test-cases/audio/70-midi-keyboard-recording.md)
