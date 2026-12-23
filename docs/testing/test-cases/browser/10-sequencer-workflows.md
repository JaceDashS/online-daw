# Sequencer Workflow Test Cases

## Demo And Editor

- Input — A fresh browser profile and the QA project JSON.
- Steps — Check the loaded demo and Record button. Import the fixture through the file picker, enable snap and move the pitch 60 note one beat, then undo.
- Result — The demo has clips and Record is disabled. The note advances 480 ticks and undo restores it, with pitch, duration and count preserved.
- Test — `e2e/sequencer.spec.ts`.

## Piano Preview

- Input: MIDI 60 and 61 on the editor keyboard.
- Steps: Follow the [piano release scenarios](../editor/30-midieditor.md#piano-preview-release) while monitoring Web Audio source starts and stops.
- Result: Each active source receives one prompt stop for its own press.
- Test: [e2e/sequencer.spec.ts](../../../../e2e/sequencer.spec.ts) — releases the original piano preview on key, outside, blur and editor close

## Mixer Gates

- Input — Piano and long-part channels in the QA project.
- Steps — Mute piano manually, toggle solo on the long-part channel, clear the manual mute and solo piano.
- Result — Manual mute survives the first solo cycle. The second channel's automatic mute clears when solo is released.
- Test — `e2e/sequencer.spec.ts`.

## Bundled Codec

- Input — Every bundled Ogg sample and a separate browser page with a rejecting decoder.
- Steps — Decode the assets in an OfflineAudioContext. In the second page, preview different keys before and after dismissing the warning.
- Result — Every asset produces non-silent mono audio. The warning appears once and stays dismissed.
- Test — `e2e/sample-decode.spec.ts`.

## Collaboration

- Input — Host and guest in separate Chromium profiles with fixture REST and signaling responses.
- Steps — Host with a QA project and an extra track, let the guest join, then make track changes and audition changes on each side.
- Result — The guest receives the host snapshot and the two sides exchange track changes over native WebRTC. Guest mute and host solo stay local.
- Test — `e2e/collaboration.spec.ts`.

[Browser test coverage](../../20-browser-tests.md)

## Shared Project Import

- Input — Two connected Chromium profiles with a shared song, a local JSON file and a one-note MIDI file.
- Steps — Attempt JSON replacement on both peers, import MIDI into a new track, then leave and reopen JSON as the guest.
- Result — Both peers keep their edits and receive the new track and part. Only the guest loads the local project after leaving.
- Test — [Collaboration workflow](../../../../e2e/collaboration.spec.ts) · [Load rules](../../../specs/app/30-project-save-load-specification.md#collaboration)
