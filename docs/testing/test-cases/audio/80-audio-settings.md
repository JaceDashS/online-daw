# Audio Settings

- [Spec](../../../specs/audio/80-audio-settings.md)
- [Design](../../../design/audio/80-audio-settings.md)

## Default Buffer Size

- Input: 새 곡, `settings`가 없는 옛 파일
- Steps: 곡을 연다.
- Result: 2048이며 `latencyHint`는 2048/24000초다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "a new song and a song without the field use 2048"
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "uses 2048 by default and keeps a new size in the saved project"

## Invalid Stored Value

- Input: `audioBufferSize`가 숫자가 아니거나 목록에 없음, `settings`가 객체가 아님
- Steps: 곡을 연다.
- Result: 로드는 성공하고 2048로 읽는다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "an invalid stored value reads as the default without failing the load"

## Saved With The Song

- Input: 모르는 필드가 있는 `settings`
- Steps: 크기를 바꾸고 저장하거나 복구 사본을 읽는다.
- Result: 새 값과 모르는 필드가 남고 실행 취소 기록은 늘지 않는다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "a change is stored in the song, keeps unknown fields and survives the recovery copy"

## Room Keeps Own Size

- Input: 호스트와 참가자의 크기가 다름
- Steps: 참가자가 초기 상태를 받고, 호스트가 크기를 바꾼다.
- Result: 참가자의 값은 그대로이며 크기는 전송되지 않는다.
- Test: [sync tests](../../../../scripts/sync-tests/index.ts) → "SyncManager: the buffer size stays with each participant"

## Change While Playing

- Input: 재생 중
- Steps: 1024를 고르고 일시정지한다.
- Result: 적용이 미뤄진다는 문장이 보이고, 멈춘 뒤에 새 힌트로 컨텍스트를 만든다.
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "says that a size chosen while playing applies when playback stops"

## Keyboard And Menus

- Input: File 메뉴, MIDI 메뉴
- Steps: 키보드로 창을 열고 Tab, Escape를 누른다. MIDI 메뉴와 창 사이를 오간다.
- Result: 포커스는 창 안에 머물고 닫으면 연 버튼으로 돌아온다. MIDI 장치 선택은 MIDI 메뉴에만 있다.
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "works with the keyboard and is reachable from the MIDI menu"

## Microphone On Demand

- Input: 가짜 마이크
- Steps: 창을 열고 Use microphone, Stop microphone, 다시 Use microphone, Escape를 누른다.
- Result: 누르기 전에는 마이크를 열지 않고, 레벨이 움직이며, 멈추거나 닫으면 트랙이 끝난다.
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "asks for the microphone only on the button, shows the level and releases it"

## Microphone Refused

- Input: 권한을 거절하는 브라우저
- Steps: Use microphone을 누른다.
- Result: 거절됐다는 문장과 할 일을 보여 주고 레벨 표시는 없다.
- Test: [audio-settings-refused.spec.ts](../../../../e2e/audio-settings-refused.spec.ts) → "explains a refused microphone and shows no level"

## Missing Device And Invalid Local Values

- Input: 저장값이 깨졌거나 저장한 장치가 없음
- Steps: 앱을 켜고 창을 연다.
- Result: 값마다 기본값을 쓰고, 없는 장치는 시스템 장치로 바꾸며 알린다. 범위를 넘는 보정은 잘린다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "device settings fall back to the default for each invalid value"
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "a missing device falls back to the system device"
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "restores the local values and falls back when a saved device is gone"

## Recording Offset

- Input: 출력 지연, 입력 지연, 수동 보정
- Steps: 보정값을 계산한다.
- Result: 자동값에 수동 보정을 더한다. `outputLatency`가 없으면 `baseLatency`를 쓴다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "the recording offset adds the manual correction to the reported latencies"

## Heard Playhead

- Input: 출력 지연이 있는 시계 보고
- Steps: 기준점이 들리기까지의 시간을 구한다.
- Result: 그 시간만큼 재생 헤드가 기다린다. 믿을 수 없는 값은 쓰지 않는다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "the playhead waits until the anchor is heard"

## Buffer Hint Once

- Input: 크기 2048, MIDI 건반이 연결됨
- Steps: 음을 두 번 치거나 녹음을 두 번 켠다.
- Result: 알림은 한 번이고 Open settings가 창을 연다. 512 이하에서는 뜨지 않는다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "the buffer hint shows once, only for 1024 or more, and opens the settings"
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "shows the buffer hint once on a MIDI note"
- Test: [audio-settings.spec.ts](../../../../e2e/audio-settings.spec.ts) → "shows the buffer hint once on arming the recording"

## Desktop Permissions

- Input: 앱의 페이지, 다른 주소, 카메라 요청
- Steps: 권한을 판정한다.
- Result: 앱의 페이지의 마이크와 출력 장치만 허용한다.
- Test: [audio-settings-tests.ts](../../../../scripts/unit-tests/audio-settings-tests.ts) → "media permissions are limited to the app page"
- Test: [electron-tests.ts](../../../../scripts/sync-tests/electron-tests.ts) → "the microphone is allowed for the app page only"
