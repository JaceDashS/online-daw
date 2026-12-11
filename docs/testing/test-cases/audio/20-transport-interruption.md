# Transport Interruption Test Cases

- Input — A sounding sample, a pad in attack, a preview in release, and a sample 2 ms from onset.
- Steps — Stop twice, then schedule another note and let the old sources end.
- Result — The sample and pad get one 5 ms fade each, the preview ends at its earlier release deadline, and the future sample is cancelled immediately. The replacement remains active.
- Test — `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → “transport interruption fades sounding groups once, bounds previews and cancels near-future starts”.

- Input — A click with 3 ms left and an upcoming metronome tick.
- Steps — Clear the metronome schedule, stop again and schedule the revisited beat.
- Result — The click fades by its existing end, the upcoming tick never starts, and the beat schedules again.
- Test — `scripts/unit-tests/index.ts` → “Metronome bounds active fades and cancels ticks queued for after a seek”.

## Ended Source Rejects Stop

- Input — A two-oscillator pad with one source already stopped and a future lead note.
- Steps — Simulate a stop error from the ended oscillator and stop playback.
- Result — The other oscillator stops at the fade endpoint and the future lead note is cancelled immediately.
- Test — `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → “a failed stop on an ended oscillator does not interrupt the remaining stop calls”.

[Design](../../../design/audio/20-transport-interruption.md)
