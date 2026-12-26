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

## Channel State Round Trip

- Input: A file with bank select, program 40, CC7, CC10, CC11, CC1, an RPN 0 bend range, a later CC7 and a pitch bend.
- Steps: Import, export, import again and export again.
- Result: Volume and pan sliders take the first values, every message is in the first export and both exports have the same bytes.
- Test: [scripts/unit-tests/midi-roundtrip-tests.ts](../../../../scripts/unit-tests/midi-roundtrip-tests.ts) — program, bank, volume, pan, controllers and pitch bend survive two round trips

## Slider Mapping

- Input: Every CC7 and CC10 value from 0 to 127.
- Steps: Convert to the slider value and back.
- Result: Each value is unchanged and 100, 0, 64 and 127 map to 0 dB, left, center and right.
- Test: [scripts/unit-tests/midi-roundtrip-tests.ts](../../../../scripts/unit-tests/midi-roundtrip-tests.ts) — CC7 and CC10 map to the sliders and back for every value

## Fade In From Volume Zero

- Input: A track whose CC7 is 0 at the start and rises to 64 and 96 during the first note, and a track that stays at 0.
- Steps: Import, export and import again.
- Result: The slider of the first track is 96, and the exported file still starts at 0 and rises. The second track stays at 0.
- Test: [scripts/unit-tests/midi-roundtrip-tests.ts](../../../../scripts/unit-tests/midi-roundtrip-tests.ts) — a fade in from CC7 zero is not imported as a silent track

## Channel Mixes In One Track

- Input: One track with two channels that have different CC7, CC10 and programs.
- Steps: Export, then move the volume slider and export.
- Result: The first export keeps each channel. After the move both channels get the slider volume and keep their pan.
- Test: [scripts/unit-tests/midi-roundtrip-tests.ts](../../../../scripts/unit-tests/midi-roundtrip-tests.ts) — different channel mixes of one track are kept until the slider moves

## Instrument Change Drops Program

- Input: An imported violin track.
- Steps: Choose Bass, then Piano, export, then undo and redo.
- Result: The export uses the piano program without bank select. Undo restores program 40.
- Test: [scripts/unit-tests/midi-roundtrip-tests.ts](../../../../scripts/unit-tests/midi-roundtrip-tests.ts) — choosing an instrument drops the program and undo brings it back

## Bends Follow Edits

- Input: A part with a bend up and a later reset.
- Steps: Split at the bend, move, trim, merge, duplicate, paste, clone and change the meter, with undo.
- Result: Bends stay with their notes and a split releases and restores a held bend.
- Test: [scripts/unit-tests/midi-roundtrip-tests.ts](../../../../scripts/unit-tests/midi-roundtrip-tests.ts) — split, merge, move, trim, copies and meter changes keep bends with their notes

## Range Export State

- Input: A held bend, expression value and RPN set before the exported range.
- Steps: Export the range.
- Result: The bend and expression are restored at the range start, the RPN stays at its tick and the later reset is included.
- Test: [scripts/unit-tests/midi-roundtrip-tests.ts](../../../../scripts/unit-tests/midi-roundtrip-tests.ts) — a range export restores the bend and controller state at its start and releases it

## Imported Tracks Keep Channel State

- Input: A merged import with another PPQN, and a two track file with one track chosen.
- Steps: Plan the merge, choose one track and export.
- Result: Programs, mixes and scaled bends are kept. Tracks with different settings on one channel get separate channels.
- Test: [scripts/unit-tests/midi-roundtrip-tests.ts](../../../../scripts/unit-tests/midi-roundtrip-tests.ts) — merged and multi track imports keep bends, programs and mixes

## Bend Playback

- Input: A bend during one note that is still held when the next note starts, and an RPN range of 12 semitones.
- Steps: Build playback events.
- Result: Each note carries its pitch changes, scaled by the range. A file without bends has none.
- Test: [scripts/unit-tests/midi-roundtrip-tests.ts](../../../../scripts/unit-tests/midi-roundtrip-tests.ts) — playback events follow the bend, its RPN range and edits of the part position

## Bend Scheduling

- Input: A synth note and a sample note with a bend.
- Steps: Schedule both.
- Result: Detune changes at the bend time and keeps the preset detune.
- Test: [scripts/unit-tests/audio-engine-lifecycle-tests.ts](../../../../scripts/unit-tests/audio-engine-lifecycle-tests.ts) — a pitch bend is scheduled on synth and sample detune and keeps the preset detune

## Damaged Channel Fields

- Input: A project whose new fields hold wrong types and out of range values.
- Steps: Export, build playback events and ask for the tooltip.
- Result: The values are ignored and the output equals a project without them.
- Test: [scripts/unit-tests/midi-roundtrip-tests.ts](../../../../scripts/unit-tests/midi-roundtrip-tests.ts) — damaged new values are ignored and old projects export as before

## Bends In Recovery Copy

- Input: A project with pitch bends.
- Steps: Make and read a recovery copy.
- Result: The bends are unchanged.
- Test: [scripts/unit-tests/midi-roundtrip-tests.ts](../../../../scripts/unit-tests/midi-roundtrip-tests.ts) — a recovery copy keeps the bends

## Channel State In Rooms

- Input: A track with a program and mix and a part with bends.
- Steps: Add them, change the instrument, undo and split the part, and apply the messages on a peer.
- Result: The peer has the same values and drops and restores the program with the instrument.
- Test: [scripts/sync-tests/index.ts](../../../../scripts/sync-tests/index.ts) — MIDI program, mix and pitch bends reach peers, and an instrument change drops and restores the program

## Imported Violin In Browser

- Input: A violin file with CC7 60 and a pitch bend.
- Steps: Import it as a new project and press Play.
- Result: The instrument tooltip names Violin, the volume slider shows 60 and no page error occurs.
- Test: [e2e/editing.spec.ts](../../../../e2e/editing.spec.ts) — an imported violin with a pitch bend names its program, sets the volume and plays
