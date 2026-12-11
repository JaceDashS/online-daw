# Mixer Smoothing Test Cases

- Input — Quick track volume and pan changes, repeated requests, and queued notes with old mix values.
- Steps — Apply the changes during playback, including a rapid reversal, and dispatch the queued notes.
- Result — Each changed target uses a 10 ms time constant. Duplicate requests and note dispatch leave the automation alone.
- Test — `scripts/unit-tests/audio-engine-lifecycle-tests.ts`, `scripts/unit-tests/playback-live-edit-tests.ts` and `scripts/sync-tests/index.ts` for typed remote mixer updates.

- Input — Master volume and pan previously set by the user.
- Steps — Change both controls and recreate the context.
- Result — The recreated mixer initializes at the last requested targets.
- Test — `scripts/unit-tests/audio-engine-lifecycle-tests.ts`.

[Design](../../../design/audio/30-mixer-smoothing.md)
