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

## Volume Fader Range

- Input: Fader positions 0 to 120 and stored volumes 0, 100/120, 101/120, 1.0 and 400/120.
- Steps: Convert each position to a volume and back, and format each volume.
- Result: Every position round trips. Position 120 is volume 1.0, a stored 400/120 shows position 120, and the labels are -∞ dB, 0.0 dB, +0.1 dB and +1.6 dB.
- Test: [scripts/unit-tests/timeline-ui-tests.ts](../../../../scripts/unit-tests/timeline-ui-tests.ts) — the volume fader maps positions linearly and ends at the loudest playable volume

- Input: A project whose first track and master volume are 400/120.
- Steps: Load it, wheel up on the track fader, then wheel down one step.
- Result: Track list, mixer channel and master show +1.6 dB. Wheel up keeps the stored value. Wheel down stores 119/120 and shows +1.5 dB.
- Test: [e2e/wheel-controls.spec.ts](../../../../e2e/wheel-controls.spec.ts) — a stored volume above 1.0 shows the loudest level and steps down from the top

[Specification](../../../specs/audio/30-mixer-smoothing.md#volume-fader-range) · [Design](../../../design/audio/30-mixer-smoothing.md#volume-fader-range)
