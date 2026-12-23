# Meter Independent Timing Scenarios

- Code: `src/domain/timing/timingConversions.ts` (`ticksToSeconds`, `secondsToTicks`), `src/core/audio/Metronome.ts`, `src/components/EventDisplay/EventDisplayCalculations.ts` (`calculatePartDropPosition`).
- Specification: [MIDI Standard Compliance](../../../specs/app/20-midi-standard-compliance.md).
- Rule: PPQN and MPQN are quarter-note based, so tick to second conversion never depends on the time signature. The denominator only sets bar and beat layout. Beat length in seconds is `(60 / bpm) * (4 / beatUnit)`.

## Notes Align With The Ruler In 6/8

- Input: PPQN 480, 120 BPM (MPQN 500,000), time signature 6/8. A note starts at the beginning of bar 2 (tick 1440).
- Steps: Playback and the editor convert tick 1440 with `ticksToSeconds`. The ruler draws bar 2 at 6 beats × 0.25 s.
- Result: The note starts at 1.5 s, exactly on the ruler's bar 2 line. A quarter note (480 ticks) lasts 0.5 s, the same as in 4/4.
- Test: `scripts/midi-tick-tests/index.ts` → "6/8 @120 BPM 한 마디(1440 tick)는 1.5초이고 4분음표는 0.5초다".

## Seconds To Ticks Ignores The Denominator

- Input: 2 s start and 1 s duration at 120 BPM, PPQN 480, in 6/8 and in 4/4.
- Steps: Call `secondsToTicks` for both meters.
- Result: Both return start tick 1920 and duration 960 ticks. Before this fix, 6/8 returned 3840 and 1920, so x/8 projects played twice as fast as the ruler and the exported MIDI tempo.
- Test: `scripts/midi-tick-tests/index.ts` → "6/8 박자에서도 tick↔초 변환은 4분음표 기준 PPQN/MPQN만 사용한다".

## Metronome Accents Every Bar In 6/8

- Input: Metronome on, 6/8 at 120 BPM.
- Steps: `Metronome.scheduleTicks` uses a beat length of (60 / 120) × (4 / 8) = 0.25 s.
- Result: Six clicks per bar, with the accent every 1.5 s on the ruler's bar lines. In 4/4 the beat stays 0.5 s and the bar 2 s.
- Test: `scripts/unit-tests/index.ts` → "Metronome beats follow the time signature denominator (6/8 @120 BPM)".

## Part Drag Distance In 6/8

- Input: 6/8 at 120 BPM, PPQN 480, zoom 100 px/s. A part is dragged 50 px to the right.
- Steps: `calculatePartDropPosition` converts 0.5 s with 960 ticks per second.
- Result: The part moves by 480 ticks (one quarter note), the same distance it visibly moved on the ruler.
- Test: `scripts/unit-tests/index.ts` → "calculatePartDropPosition converts drag distance with quarter-note ticks in 6/8".

## Existing Projects In x/8 Or x/2 Meters

- Input: A project saved before this fix in 6/8 (or 2/2) with notes and a tempo.
- Steps: Open it. Stored ticks and MPQN are unchanged.
- Result: Playback is slower than before in x/8 (half speed) and faster in x/2 (double speed), and now matches the ruler, the metronome and other MIDI players. Projects in x/4 meters are unchanged.
## Part-relative time

- Input: A nonzero part origin before an imported tempo change.
- Steps: Convert a note's endpoints to local seconds and invert each endpoint.
- Result: Both stored ticks round-trip; meter changes do not alter elapsed seconds at a fixed tick.
## Trimmed MIDI export

- Input: A part at ticks 480–960 with overlapping and wholly hidden notes.
- Steps: Export and parse the MIDI bytes with a locator overlapping the audible endpoints.
- Result: Hidden notes are omitted, edge notes stop at the clip boundary, and locator selection does not rebase their onset.
## Exact sustain boundary at a tempo change

- Input: In the multi-tempo benchmark, a clipped note ends at tick 264000 and CC64 goes down on the same channel at that exact tick.
- Steps: Build playback events, with the pedal released 480 ticks later.
- Result: CC64-down at note-off sustains the voice: 0.675 seconds instead of the legacy 0.075 seconds caused by floating-point ordering. A pedal-up at note-off releases it; other channels do not participate.
## Merge at a different MIDI resolution

- Input: A 960-PPQN source containing two tracks and a 480-PPQN destination with nine tracks.
- Steps: Merge starting at track 9, then try starting at track 10.
- Result: The first merge reuses track 9 and adds track 10; one source quarter remains one destination quarter. The second request on the original nine-track project fails before adding anything.

## Metronome follows the tempo map

- Input: PPQN 480, 4/4, 120 BPM from tick 0 and 60 BPM from tick 1920.
- Steps: Schedule metronome ticks from 1 s up to 5 s.
- Result: Clicks at 1, 1.5, 2, 3 and 4 s. The click at 2 s is the accent of the second measure.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — Metronome clicks follow every tempo change of the tempo map

## Compiled tempo map conversions match the reference

- Input: Random tempo maps (0 to 300 events, duplicate ticks included) at PPQN 96, 480 and 960, with positive and negative ticks and seconds.
- Steps: Convert through the cached entry points and through the reference conversion functions.
- Result: Both return identical values.
- Test: [scripts/unit-tests/compiled-tempo-tests.ts](../../../../scripts/unit-tests/compiled-tempo-tests.ts)

## Toolbar measure number follows the tempo map

- Input: 4/4, PPQN 480, 120 BPM for the first measure and 60 BPM after it.
- Steps: Read the toolbar measure at 0, 1.99, 2, 4, 5.99 and 6 seconds.
- Result: Measures 1, 1, 2, 2, 2 and 3.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — toolbar measure number follows tempo changes
