# Loop Playback

## Many Passes

- Input: 120 BPM, 2마디 범위, 메트로놈 켜짐
- Steps: 120회차를 재생한다.
- Result: 모든 음과 박이 2초 격자에 있고 누락과 중복이 없다. 끝 tick의 음은 울리지 않고 걸친 음은 끝에서 멈춘다.
- Test: [loop-playback-tests.ts](../../../../scripts/unit-tests/loop-playback-tests.ts) → "120 passes keep every onset and click on the grid without drift"

## Short Range

- Input: 240 BPM의 한 박 범위
- Steps: 200회차를 재생한다.
- Result: 0.25초마다 음이 하나씩 울린다.
- Test: [loop-playback-tests.ts](../../../../scripts/unit-tests/loop-playback-tests.ts) → "a one beat loop shorter than the look-ahead repeats every pass"

## Start After The End

- Input: 범위 끝에서의 재생
- Steps: 재생한다.
- Result: 반복하지 않고 이어서 재생한다.
- Test: [loop-playback-tests.ts](../../../../scripts/unit-tests/loop-playback-tests.ts) → "starting at or after the range end plays on"

## Edit During Loop

- Input: 반복 중의 프로젝트
- Steps: 음표를 더하고 지운다.
- Result: 다음 음부터 매 회차에 반영한다.
- Test: [loop-playback-tests.ts](../../../../scripts/unit-tests/loop-playback-tests.ts) → "notes edited during a loop apply from the next onset"

## Move Range During Loop

- Input: 반복 중의 프로젝트
- Steps: 범위 끝을 한 마디 늘린다.
- Result: 지금 위치를 유지하고 새 끝에서 되돌아간다.
- Test: [loop-playback-tests.ts](../../../../scripts/unit-tests/loop-playback-tests.ts) → "moving the range during a loop keeps the position and repeats the new range"

## Tempo Change During Loop

- Input: 2마디 가운데를 반복 재생 중
- Steps: BPM을 절반으로 낮춘다.
- Result: 같은 마디 위치에서 느려진 채 이어진다.
- Test: [loop-playback-tests.ts](../../../../scripts/unit-tests/loop-playback-tests.ts) → "changing the tempo during a loop keeps the bar position"

## Loop Off

- Input: 세 번째 회차
- Steps: Loop를 끈다.
- Result: 중복 없이 범위 뒤로 이어진다.
- Test: [loop-playback-tests.ts](../../../../scripts/unit-tests/loop-playback-tests.ts) → "turning the loop off continues linearly"

## Loop On While Ringing

- Input: 범위 끝을 넘는 음이 울리는 중
- Steps: Loop를 켠다.
- Result: 울리는 음은 끝에서 멈추고 끝 tick의 음은 울리지 않는다.
- Test: [loop-playback-tests.ts](../../../../scripts/unit-tests/loop-playback-tests.ts) → "turning the loop on releases ringing voices at the range end"

## Range Creation And Removal

- Input: 범위 없는 프로젝트
- Steps: L 키, Remove range, 파트 선택 뒤 Loop를 차례로 쓴다.
- Result: 곡 전체와 선택한 파트의 마디 범위가 생기고, 지우면 반복이 꺼진다.
- Test: [song-range.spec.ts](../../../../e2e/song-range.spec.ts) → "Loop creates a range from the selection or the whole song and can remove it"

## Ruler Gestures And Handles

- Input: 퀀타이즈를 켠 룰러
- Steps: Ctrl+클릭, Alt+클릭, 양 끝 드래그 뒤 에디터를 연다.
- Result: 범위가 박에 맞춰 바뀌고 피아노 롤에도 보인다.
- Test: [song-range.spec.ts](../../../../e2e/song-range.spec.ts) → "the range follows ruler gestures and handle drags and shows in the piano roll"

## Playhead Wraps

- Input: 한 마디 범위
- Steps: Loop를 켜고 5초 재생한다.
- Result: 위치가 2초를 넘지 않고 되돌아간다.
- Test: [song-range.spec.ts](../../../../e2e/song-range.spec.ts) → "the playhead stays inside the loop while playing"

## Local In A Room

- Input: 방의 호스트와 참여자
- Steps: 범위를 만들고 지우며 다시 동기화한다.
- Result: 메시지를 보내지 않고 각자의 범위를 유지한다.
- Test: [sync tests](../../../../scripts/sync-tests/index.ts) → "SyncManager: the song range stays local to each participant"

[Specification](../../../specs/audio/60-loop-playback.md) · [Design](../../../design/audio/60-loop-playback.md)
