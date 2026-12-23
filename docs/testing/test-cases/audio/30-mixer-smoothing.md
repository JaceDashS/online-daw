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

## Longest Delay Division

- Input: A delay with the 4 beat division at 30 BPM in 4/4.
- Steps: Apply the effect parameters.
- Result: The delay time is 8 s. Slower imported timing is limited to the same 8 s.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — Delay keeps the longest division at the slowest tempo

## Idle level meters stop reading

- Input: Level meters are mounted, nothing is playing and no voice is active.
- Steps: Wait more than 10 seconds of silence, then start a voice or playback.
- Result: Analysers are not read while idle and metering resumes at 30 Hz. A tail or an echo gap of up to 10 seconds keeps metering.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — level metering stops reading analysers while nothing sounds and resumes with a source

## Master fader follows a replaced project

- Input: The mixer is open and the project is replaced with one whose master volume differs.
- Steps: Load the new project.
- Result: The master fader, pan and labels show the new project's values.
- Test: [e2e/mixer-project-replacement.spec.ts](../../../../e2e/mixer-project-replacement.spec.ts) — master fader shows the value of a replaced project

## Wheel over mixer and time signature controls

- Input: The pointer is over a mixer volume or pan slider, or a toolbar time signature select, inside a scrollable panel.
- Steps: Turn the wheel down one notch.
- Result: The value changes by one step, the panel does not scroll and the console has no passive listener warning.
- Test: [e2e/wheel-controls.spec.ts](../../../../e2e/wheel-controls.spec.ts) — wheel changes mixer and time signature controls without scrolling or warnings
