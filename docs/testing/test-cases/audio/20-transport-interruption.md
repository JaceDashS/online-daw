# Transport Interruption Test Cases

- Input — A sounding sample, a pad in attack, a preview in release, and a sample 2 ms from onset.
- Steps — Stop twice, then schedule another note and let the old sources end.
- Result — The sample and pad get one 5 ms fade each, the preview ends at its earlier release deadline, and the future sample is cancelled immediately. The replacement remains active.
- Test — `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → “transport interruption fades sounding groups once, bounds previews and cancels near-future starts”.

- Input — A click with 3 ms left and an upcoming metronome tick.
- Steps — Clear the metronome schedule, stop again and schedule the revisited beat.
- Result — The click fades by its existing end, the upcoming tick never starts, and the beat schedules again.
- Test — `scripts/unit-tests/index.ts` → “Metronome bounds active fades and cancels ticks queued for after a seek”.

[Design](../../../design/audio/20-transport-interruption.md)
