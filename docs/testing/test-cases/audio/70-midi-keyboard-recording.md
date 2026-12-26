# MIDI Keyboard and Recording

[Design](../../../design/audio/70-midi-keyboard-recording.md)

## Message Kinds

- Input: 모든 채널의 노트 켜기, 속도 0, 노트 끄기, CC64, 피치 벤드
- Steps: 메시지를 해석한다.
- Result: 노트와 페달만 받고 나머지는 무시한다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "parses note on, note off, velocity zero and sustain on every channel and ignores the rest"

## Permission On Demand

- Input: 장치가 있는 브라우저
- Steps: 앱을 켜고, MIDI 버튼을 연다.
- Result: 켤 때는 묻지 않고 버튼을 열 때 묻는다. 전에 허용했으면 켤 때 연결한다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "asks for permission only on connect, and reconnects silently when it was granted before"

## Permission Refused

- Input: 권한을 거부하는 브라우저, 지원하지 않는 브라우저
- Steps: MIDI 버튼을 연다.
- Result: 거부 상태와 할 일, Try again을 보여 준다. 지원하지 않으면 그렇게 알린다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "reports a refused permission, no device and an unsupported browser"
- Test: [midi-recording.spec.ts](../../../../e2e/midi-recording.spec.ts) → "a refused permission is asked only from the menu and says what to do"

## Plug And Unplug

- Input: 장치 없는 상태
- Steps: 녹음을 누른 뒤 장치를 꽂고 뽑는다.
- Result: 녹음은 시작하지 않고, 연결되면 메뉴와 버튼 설명에 이름을 보여 주며 뽑으면 장치 없음이 된다. 고른 장치만 듣고 선택을 기억한다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "follows plug and unplug, listens to the chosen device only and remembers the choice"
- Test: [midi-recording.spec.ts](../../../../e2e/midi-recording.spec.ts) → "a device can be plugged in and unplugged while the app is open"

## Held Keys And Pedal

- Input: 선택한 트랙, 뮤트한 트랙, 트랙 없음
- Steps: 건반과 페달을 누르고 뗀다.
- Result: 누르는 동안 울리고 페달이 붙잡으며, 모두 떼기로 멈춘다. 뮤트한 트랙과 트랙이 없을 때는 울리지 않는다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "plays held keys, keeps them through the pedal and releases everything on demand"

## Selected Track

- Input: 선택 없음, 마스터 선택, 트랙 선택
- Steps: 연주할 트랙을 정한다.
- Result: 선택한 트랙이고, 없으면 첫 악기 트랙이다. 오디오 트랙은 울리지 않고 녹음할 수 없다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "plays the selected track and falls back to the first one", "never plays an audio track and falls back to the first instrument track"; [midi-recording.spec.ts](../../../../e2e/midi-recording.spec.ts) → "an audio track can neither be recorded on nor played"

## Latency

- Input: 샘플을 읽은 피아노 트랙
- Steps: 노트 켜기를 20번 보내고 `start()`까지의 시간을 잰다.
- Result: 메시지 처리 안에서 `currentTime`에 시작한다. 2026-12-27 Chromium 중앙값 0.1~0.2ms, 장치와 출력 지연은 제외.
- Test: [midi-recording.spec.ts](../../../../e2e/midi-recording.spec.ts) → "keys sound at once through the selected track"

## Heard Time

- Input: 메시지 시각이 100ms 전이고 출력 지연이 50ms
- Steps: 오디오 시각으로 바꾼다.
- Result: 150ms 앞의 시각이다. 미래의 시각은 지금으로 본다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "converts the message time stamp to the audio time that was heard"

## New Part

- Input: 빈 트랙, 2초에서 녹음
- Steps: 2.5초에 음을 치고 끝낸다.
- Result: 마디 단위의 새 파트가 생기고 변경 하나, 실행 취소 한 단계다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "makes a part of whole bars, with the latency taken out, as one undo step and one change"

## Existing Part

- Input: 녹음 시작을 품은 파트
- Steps: 파트 끝을 넘겨 녹음하고, 피아노 롤에서 실행 취소와 다시 실행을 한다.
- Result: 파트가 늘고 한 번에 되돌아간다. 녹음 뒤의 노트 편집이 있으면 그것부터 되돌린다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "adds to the part under the record position, grows it and restores it on undo"

## Empty Recording

- Input: 음 없이 페달만 밟은 녹음
- Steps: 끝낸다.
- Result: 프로젝트와 실행 취소가 그대로다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "changes nothing for a recording without notes"

## Tempo Change

- Input: 1마디 뒤에 120에서 60 BPM
- Steps: 템포 변경을 걸쳐 음을 누른다.
- Result: tick이 템포맵을 따른다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "follows a tempo change inside the recording"

## Quantize

- Input: 퀀타이즈 켬과 끔
- Steps: 박에서 벗어난 음을 친다.
- Result: 켜면 시작만 박에 맞고 길이는 같다. 끄면 친 그대로다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "snaps note starts to the beat and keeps lengths when quantize is on"

## Early Note

- Input: 2초에서 녹음
- Steps: 1.5초와 1.9초에 음을 친다.
- Result: 1.9초의 음만 시작 위치에 기록한다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "counts a note played just before the start as the start and ignores earlier ones"

## Held At End

- Input: 누르고 있는 건반
- Steps: 녹음을 끝낸다.
- Result: 그 위치에서 음이 끝난다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "gives a key still held at the end its end there"

## Sustain Storage

- Input: 녹음 전부터 밟은 페달
- Steps: 떼고 다시 밟은 채 끝낸다.
- Result: CC64 구간으로 저장하고 재생 길이에 반영한다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "stores the pedal as CC64, closes it at the end and plays the note to it"

## Pedal Merge

- Input: 이미 CC64가 있는 파트
- Steps: 겹치는 누름을 녹음한다.
- Result: 하나의 누름이 된다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "joins an overlapping pedal press with the one already in the part"

## Loop Passes

- Input: 2초 반복 구간
- Steps: 두 회차에 걸쳐 음과 페달을 친다.
- Result: 한 파트에 쌓이고 구간 끝에서 끊기며, 지난 회차의 음이 다시 들린다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "adds every loop pass to one part and cuts a held key and the pedal at the loop end"
- Test: [midi-recording.spec.ts](../../../../e2e/midi-recording.spec.ts) → "every loop pass adds to the same part"

## Snap To Loop End

- Input: 퀀타이즈와 2초 반복
- Steps: 1.9초에 누르고 2.2초에 뗀다.
- Result: 다음 회차의 첫 음이 되고 길이 0.3초를 지킨다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "makes a note snapped to the loop end the first note of the next pass"

## Snapped Note Held Over A Pass

- Input: 퀀타이즈와 2초 반복
- Steps: 1.9초에 눌러 4.5초에 뗀다.
- Result: 다음 회차의 시작에서 끝까지의 음이다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "cuts a note snapped to the next pass at that pass end"

## Discard

- Input: 녹음 중 버림, 사라진 트랙
- Steps: 끝낸다.
- Result: 프로젝트를 바꾸지 않는다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "discards without touching the project and drops a take whose track is gone"

## Stopped Before Start

- Input: 시작을 기다리는 녹음
- Steps: 곧바로 끝낸다.
- Result: 아무것도 녹음하지 않는다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "records nothing when stopped before the transport started"

## Count In

- Input: 메트로놈 켬
- Steps: 녹음을 시작한다.
- Result: 한 마디의 클릭 뒤에 곡과 녹음이 시작하고, 일시정지 때 위치를 읽을 수 있다.
- Test: [midi-recording-tests.ts](../../../../scripts/unit-tests/midi-recording-tests.ts) → "counts in before the song moves and reports a halt while the position is still known"
- Test: [midi-recording.spec.ts](../../../../e2e/midi-recording.spec.ts) → "counts in with the metronome on"

## Record Undo And Reopen

- Input: 빈 드럼 트랙
- Steps: `R`로 녹음하고 실행 취소, 다시 실행, 저장, 열기를 한다.
- Result: 녹음 중에 음이 보이고, 한 번에 되돌아가며, 저장한 파일에 같은 노트가 있다.
- Test: [midi-recording.spec.ts](../../../../e2e/midi-recording.spec.ts) → "records on the selected track, undoes in one step and survives save and open"

## Electron Permission

- Input: 앱 페이지와 다른 페이지의 MIDI 요청
- Steps: 권한 핸들러를 부른다.
- Result: 앱 페이지만 허용하고 다른 권한은 그대로다.
- Test: [electron-tests.ts](../../../../scripts/sync-tests/electron-tests.ts) → "grants MIDI to the app page only and leaves other permissions at the default"

## Stuck Notes

- Input: 실제 건반을 누른 상태
- Steps: 창 전환, 페이지 숨김, 트랙 삭제, 곡 교체, Stop을 한다.
- Result: 남는 소리가 없다.

## Real Keyboard

- Input: 실제 MIDI 건반
- Steps: 연결, 연주, 녹음, 뽑기를 한다.
- Result: 박에 맞춰 친 음이 박에 기록된다. 아직 실제 장치로 확인하지 않았다.
