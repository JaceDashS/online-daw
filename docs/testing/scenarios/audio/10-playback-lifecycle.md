# Playback Lifecycle Scenarios

- Code: `src/core/audio/AudioEngine.ts` (`previewNote`, `stopPreview`, `ensureReady`, `scheduleNote`, `scheduleAfterSampleLoad`, `invalidatePendingSampleRetries`, `stopAll`), `src/core/audio/PlaybackController.ts` (`seek`, `resetSchedule`).
- Related documentation: [Batch Sample Loading](../../../architecture/optimization-design/implementation-level/audio-playback/batch-sample-loading.md).

## Repeated Preview Of The Same Pitch

- Input: A piano key or note at MIDI 60 previewed twice within 10 ms (fast double click or a drag that returns to the same pitch).
- Steps: The first `previewNote(60)` starts a source. The second call frees the slot and schedules a 10 ms fade on the audio clock for the old voice. The new voice takes the slot. Release calls `stopPreview(60)`.
- Result: The newest piano preview stops within the 10 ms fade on release. The old voice's `onended` callback cannot remove the new entry.

## Preview Released Before Its Sample Is Decoded

- Input: A pitch whose sample is not cached yet. The key is pressed and released (or `stopAll()` runs) before decoding finishes.
- Steps: `previewNote` stores a request token for the pitch before its first await. `stopPreview` (key-up), `stopAll()` and `dispose()` remove the token. After readiness and after decoding, `previewNote` checks the token and the audio context again before creating a source.
- Result: No voice starts after the release. If the engine was disposed meanwhile, nothing dereferences the cleared context.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "cold preview released before decode never starts a voice", "stopAll before decode cancels a pending preview".

## Two Cold Presses And One Release On The Same Pitch

- Input: An uncached pitch pressed twice quickly, then released once, with decoding finishing after the release.
- Steps: The second press replaces the first press's token. The release removes the second token.
- Result: Neither request starts a voice, so no unaddressable preview is left ringing. When decoding finishes between the second press and the release, only the second press sounds and the release stops it.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "two cold presses and one release on the same pitch start nothing", "only the latest of two presses sounds when decode finishes before release".

## Engine Readiness Retry After A Failed Load

- Input: The piano SFZ request fails once (offline or blocked), then succeeds.
- Steps: Press play, which runs `ensureReady()` and rejects. Restore the network and press play again.
- Result: The second play prepares the engine and sounds. The failed `readyPromise` is not reused. The same applies when `AudioContext` is unavailable: the call returns without caching a ready state.

See [Sample Decoding Test Cases](../../test-cases/audio/10-sample-decoding.md) for bundled decoder failures and context replacement.

## Unmuted Track Whose Samples Were Never Loaded

- Input: A project with a drum track that is muted when playback starts, so its samples are not prefetched. During playback the track is unmuted while the next drum hit is at least a short decode time ahead.
- Steps: The mute change rebuilds the schedule from the current position. `scheduleNote()` finds no buffer, so `scheduleAfterSampleLoad()` loads it and calls `scheduleNote()` again once it is decoded.
- Result: The hit sounds at its scheduled time if decoding finished at least 5 ms before its start time. If decoding finishes after its start time, that hit is skipped instead of sounding late. Later hits play normally.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "a scheduled note retries once after its sample loads in time" (engine level; the unmute flow itself is a manual check).

## Known Limitation Live Added Notes

- Input: Playback running. A note is added to a part ahead of the playhead.
- Steps: Adding a note does not rebuild the playback schedule; the scheduler keeps the event list built at the last reset.
- Result: The new note is not heard until the schedule is rebuilt (stop and play, seek, or a mute/solo change). This is a known limitation and is deferred.

## Seek While A Sample Is Loading

- Input: A note waiting for its sample to load. The user seeks; the audio context resume takes a moment.
- Steps: `seek()` calls `stopAll()` synchronously before its first await, which stops old voices and advances the stop generation. `resetSchedule()` also calls `invalidatePendingSampleRetries()` for every full schedule rebuild.
- Result: The old note never starts, even if its decode finishes during the seek wait. Notes at the new position schedule normally, including their own load retries.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "a schedule rebuild discards a pending sample retry" (engine level; the seek ordering in `PlaybackController` is checked in code).

## No Sound After Stop While A Sample Is Loading

- Input: A note waiting for its sample to load, then the user presses stop or seeks.
- Steps: `stopAll()` increments `stopGeneration`. The load finishes afterwards.
- Result: The waiting note is discarded and makes no sound.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "stopAll discards a pending sample retry".
# Metronome seek and disposal

- Input: Playback with metronome beats already submitted ahead of the playhead.
- Steps: Seek backwards, resume through the same beat, then dispose the controller.
- Result: Sounding beats fade for up to 5 ms, future beats are cancelled immediately, and revisited beats play once. See [Transport Interruption Test Cases](../../test-cases/audio/20-transport-interruption.md).

## Edits before the next scheduling window

- Input: A running transport or a start waiting for sample prefetch.
- Steps: Replace the project during prefetch; after startup add a note exactly at the window end, remove another future note, then change tempo.
- Result: The replacement mixer and notes are used; surviving future notes play once at the edited times.
## Removing one queued unison

- Input: Two identical future notes in the current lookahead window, with an unrelated note ringing.
- Steps: Delete just one unison before its start, including while its sample is still decoding.
- Result: Only one unison sounds, no removed voice starts after decoding, and the ringing note continues.
