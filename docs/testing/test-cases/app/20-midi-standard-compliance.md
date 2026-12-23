# MIDI Track Bounds

[Design](../../../design/app/20-midi-standard-compliance.md) · [Specification](../../../specs/app/20-midi-standard-compliance.md#dense-midi-tracks)

## Dense Notes

- Input: tick 0부터 10 tick 간격으로 길이 10 tick인 음표 150,000개
- Steps: MIDI 파일로 저장하고 EndOfTrack을 확인한 뒤 다시 불러온다.
- Result: 음표 수와 각 시작 및 길이가 유지된다. 파트와 트랙은 tick 1,500,000에서 끝난다.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — dense MIDI notes retain every tick and the final EndOfTrack through binary round-trip

## Control Changes

- Input: 음표 없이 컨트롤 변경만 있는 트랙
- Steps: 저장한 MIDI 파일을 다시 불러온다.
- Result: 첫 변경이 파트 시작이고 마지막 변경이 파트 끝이다. 각 변경 시각은 파트 시작을 기준으로 복원된다.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — CC-only MIDI bounds use the first and last controller ticks

## Dense Control Changes

- Input: tick 120부터 매 tick마다 컨트롤러 1의 값이 0부터 127까지 반복되는 이벤트 150,000개
- Steps: MIDI 파일로 저장하고 다시 불러와 각 이벤트의 시각과 값을 대조한다.
- Result: 파트는 tick 120에서 시작하고 길이는 149,999 tick이다. 모든 이벤트의 상대 시각과 값이 보존된다.

## Empty and Conductor Tracks

- Input: 이름만 있는 빈 트랙과 tick 0 이후에 템포가 바뀌는 지휘 트랙
- Steps: MIDI 트랙마다 델타 시간을 합산하고 파일을 다시 불러온다.
- Result: 빈 트랙은 tick 0에서 끝나고 지휘 트랙은 마지막 메타 이벤트 시각에 끝난다. 두 트랙 모두 음표나 컨트롤 변경이 없으므로 파트를 만들지 않는다.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — empty and conductor MIDI tracks end at their last event without creating parts

## Malformed Files

- Input: A truncated track declaring a huge length, a five byte variable-length value, an unknown chunk, a longer header, division 0, tempo 0 and a time signature numerator 0.
- Steps: Import each file.
- Result: Truncation, the long value and division 0 fail at once with a clear error. Unknown chunks and extra header bytes are skipped. Zero tempo and numerator are ignored. A wrong track length with EndOfTrack still loads.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — a truncated track with a huge or negative length fails quickly with a clear error · a wrong track length is tolerated when EndOfTrack is present · variable-length quantities longer than four bytes are rejected · unknown chunks and a longer MThd are skipped · zero division, zero tempo and a zero time signature numerator never reach the project

## Notes Without Note Off

- Input: A track with two held notes whose EndOfTrack is at tick 296.
- Steps: Import the file.
- Result: Both notes end at tick 296.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — notes without a Note Off are closed at the end of the track

## Tempo Export Range

- Input: Tempos of 70 BPM and 3 BPM.
- Steps: Export and import the MIDI bytes.
- Result: MPQN is 857143 (rounded) and 16777215 (the 24 bit limit).
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — tempo export rounds mpqn and clamps it to 24 bits

## Range Export Pedal State

- Input: A pedal pressed before the range, then released and pressed again after the range end while a selected note still sounds.
- Steps: Export a locator range and import the bytes.
- Result: The selected notes have the same start and sustained length as in playback.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — range export keeps the pedal state that the selected notes hear

## Trimmed Controllers

- Input: A trimmed part whose pedal-down is before its left edge and whose release is after its right edge.
- Steps: Compare playback of the project with playback of the exported and imported MIDI.
- Result: Both sound the clipped note from 1 s for 1.5 s.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — trimmed parts with controllers outside their bounds sound the same after MIDI export
