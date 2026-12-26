# Audio Settings

- Input: project의 `settings`, 이 컴퓨터의 localStorage, 브라우저의 장치 목록과 지연 보고
- Output: `AudioContext`의 `latencyHint`와 출력 장치, 입력 레벨, 재생 헤드 위치, 녹음 보정값
- Code: [projectSettings.ts](../../../src/domain/projectSettings.ts), [settingsActions.ts](../../../src/store/actions/settingsActions.ts), [audioDeviceSettings.ts](../../../src/utils/audioDeviceSettings.ts), [recordingOffset.ts](../../../src/utils/recordingOffset.ts), [outputDevice.ts](../../../src/core/audio/outputDevice.ts), [micMonitor.ts](../../../src/core/audio/micMonitor.ts), [bufferSizeHint.ts](../../../src/core/audio/bufferSizeHint.ts), [AudioSettingsDialog.tsx](../../../src/components/AudioSettings/AudioSettingsDialog.tsx), [playbackTimeline.ts](../../../src/core/audio/playbackTimeline.ts), [mediaPermissions.ts](../../../electron/mediaPermissions.ts)
- Spec: [Audio Settings](../../specs/audio/80-audio-settings.md)
- Architecture: [Overview](../../architecture/10-overview.md)
- Test cases: [Audio Settings](../../testing/test-cases/audio/80-audio-settings.md)

## Storage

| 값 | 저장 위치 | 읽을 때 |
|---|---|---|
| 버퍼 크기 | project `settings.audioBufferSize` | `readAudioBufferSize`가 목록에 없는 값을 2048로 읽는다. 원본은 고치지 않는다 |
| 장치, 보정, 안내를 봤는지 | localStorage `online-sequencer:audio-devices` | 값마다 검사해 기본값으로 바꾼다 |
| MIDI 입력 | [MIDI Keyboard and Recording](70-midi-keyboard-recording.md)의 저장값 | 그 문서를 따른다 |

`setAudioBufferSize`는 `settings`의 다른 필드를 보존하고 `settings` 이벤트를 알린다. 편집 기록을 만들지 않으며, 음표를 다루는 구독자는 이 이벤트를 무시한다. `SyncManager`는 이 이벤트를 보내지 않고, 초기 상태에서 `audioBufferSize`를 빼며, 받은 쪽은 자기 값을 유지한다.

## Applying The Buffer Size

`latencyHint = bufferSize / 48000 * 2`초다. 트랜스포트가 값의 변화를 보고 [오디오 버퍼 크기](../playback/90-audio-buffer-size.md)대로 컨텍스트를 다시 만든다. 그때 누르고 있던 MIDI 건반을 놓고, 새 컨텍스트에 선택한 트랙의 샘플을 다시 준비한다.

## Devices

- 출력: `outputDevice`가 살아 있는 모든 컨텍스트(재생, 미리듣기)를 등록받아 `setSinkId`를 부른다. 컨텍스트를 새로 만들어도 같은 장치를 쓴다. `devicechange`마다 다시 맞춘다.
- 입력: 창의 버튼을 눌렀을 때만 `getUserMedia`를 부른다. 저장한 장치를 `exact`로 열고, 없으면 시스템 마이크로 연다. 레벨은 전용 `AudioContext`의 `AnalyserNode`로 읽고 소리는 내보내지 않는다. 여는 동안 창이 닫히면 받은 트랙을 바로 멈춘다.
- MIDI: 창의 **Open MIDI input**은 창을 닫고 `requestMidiMenu`로 MIDI 메뉴를 연다.

## Heard Position

화면 클럭은 오디오 기준점이 스피커에서 들리는 시각에 맞춰 돈다(`getAnchorHeardDelaySeconds`).

1. `AudioContext.getOutputTimestamp()`의 `contextTime`·`performanceTime`으로 지금 들리는 컨텍스트 시각을 센다. 지연이 0초에서 1초 사이일 때만 믿는다.
2. 아니면 `currentTime` 기준의 남은 시간에 `outputLatency`(0초 초과 1초 이하)를 더한다. 둘 다 없으면 지연을 더하지 않는다.

새 컨텍스트의 출력 시각은 처음 약 100ms 동안 0이므로, 재생 시작 전에 최대 500ms까지 기다린다(`waitForOutputClock`). 재생 중에는 500ms마다 다시 재고, 들리는 시각이 50ms 넘게 어긋나면 클럭을 다시 맞춘다. 오디오 예약은 이 값을 읽지 않는다.

확인 방법: Windows의 Chromium 141(headless, headed)과 Chrome 159에서 `outputLatency`와 `getOutputTimestamp()`를 시간에 따라 기록했다. 생성 직후에는 둘 다 0이고 약 100ms 뒤부터 값이 있었다. 안정된 뒤 `performanceTime - contextTime * 1000`은 약 5ms 안에서 유지됐고, 2048의 `outputLatency`는 약 144ms(`baseLatency` 90ms 포함)였다. 마이크로 실제 소리를 재는 검증과 Firefox, Safari, macOS 확인은 하지 않았다.

## Recording Offset

자동값은 `(outputLatency 또는 baseLatency) + 입력 트랙의 latency`다. 실측에서 `outputLatency`가 `baseLatency`를 포함하는 것으로 보여 둘을 더하지 않는다. 소리 녹음을 구현할 때 `getRecordingOffsetSeconds`를 쓴다.

## Desktop Permissions

`mediaPermissions.ts`가 `media`와 `speaker-selection`을 앱의 주 창, 주 프레임, 앱의 주소(`file:`은 경로까지)에만 허용하고 `video`는 거부한다. 다른 권한은 바꾸지 않는다. Electron의 처리기는 세션에 하나뿐이라 MIDI의 판정과 함께 `restrictPermissions`에서 연결한다. macOS는 `NSMicrophoneUsageDescription`을 빌드 설정에 담는다. hardened runtime을 켜는 서명 빌드에 필요한 audio-input entitlement는 넣지 않았고 확인하지 않았다.

## Representative Scenario

- Input: 2048인 곡을 재생 중이며 출력 지연이 약 144ms
- Steps: 창에서 1024를 고르고 일시정지한다.
- Result: 재생 중에는 "The new size applies when playback stops."가 보이고 컨텍스트는 그대로다. 일시정지하면 `latencyHint` 1024/24000으로 새 컨텍스트를 만든다. 재생 헤드는 그동안 소리보다 앞서지 않는다.
