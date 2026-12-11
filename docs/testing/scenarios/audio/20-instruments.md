# Instrument Scenarios

## Track Selection and Mixing

- Input: Three tracks with MIDI notes and different velocities.
- Steps: Select Bass, Pad and Lead, one per track. Preview each from its editor, then play all three tracks. Solo one track and adjust its volume, pan and effects.
- Result: The editor previews the selected timbre. Playback uses the track's mixer path and responds to solo, volume, pan and effects. Synth notes generate no sample downloads.

## Retrigger and Stop

- Input: A bass preview on MIDI 69 followed immediately by a pad preview on the same pitch.
- Steps: Start the second preview, let the first end, then release the key. Stop the engine during the pad's release.
- Result: Both bass oscillators fade on retrigger. Both pad oscillators respond to key-up, and stop fades the release for up to 5 ms.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "synth previews release all oscillators and stale endings cannot stop the next voice".

## Partial Note Scheduling

- Input: A lead note from 1.0 to 1.5 seconds passed to the audio engine with playback time 1.25 seconds.
- Steps: Schedule the note, then let the oscillator reach note-off.
- Result: The oscillator plays the remaining 250 ms, then releases for 120 ms. An already-ended note produces no oscillator.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "synth playback skips sample prefetch and plays only the remaining duration plus release".

## GM Percussion Keys

- Input: A drum track with notes 35, 36, 37, 39, 41, 43, 45, 54, 56 and 58.
- Steps: Preview and play each note.
- Result: 35 and 36 use the same acoustic kick. Keys 41 and 43 share LowTom, and 45 uses MidTom. Keys 37, 39, 54, 56 and 58 trigger side stick, hand clap, tambourine, cowbell and vibraslap, respectively.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` checks the mapping and the presence of its files. Listening is a manual check.

## Descending tom fill

- Input: Drum notes 50, 48, 47, 45, 43 and 41.
- Steps: Preview each key and schedule the fill.
- Result: High, Mid and Low tom recordings each play at root pitch then two semitones below root, in both paths.

## Project Compatibility

- Input: A shared project with a pad track and a track with an unrecognized instrument ID.
- Steps: Sync the project, preview a middle C on both tracks and start playback.
- Result: The pad ID survives sync. The unrecognized ID previews piano and produces no playback events.
- Test: `scripts/sync-tests/index.ts` (initial state), `scripts/unit-tests/index.ts` (event building), `scripts/unit-tests/audio-engine-lifecycle-tests.ts` (preview fallback).
## General MIDI import

- Input: A format-1 timing conductor, a channel-10 percussion track, and melodic tracks using programs 33, 83 and 94.
- Steps: Import the file and inspect playable lanes.
- Result: Timing survives without a conductor lane. The instruments are drum, bass, lead and pad. Mixed drums/melody stay in one lane using piano; MIDI channels remain intact.

## General MIDI export

- Input: Five instrument lanes whose notes all request the same MIDI channel.
- Steps: Export MIDI and inspect channel state at the first simultaneous note.
- Result: Native melodic programs are initialized independently before their notes; drums and their controllers use channel 10 (zero-based 9). Re-import reproduces all five native sounds.
## Post-FX track mute and solo

- Input: Two pads holding long notes; another hit on each track already in lookahead.
- Steps: Mute one track, briefly solo the other, then restore both before the envelopes end.
- Result: Track meters and master receive the gated, post-effect signal. Ringing voices keep their timeline positions and may return on unmute; pending hits are reconciled without restarting transport or the click track.
## Master stereo pan

- Input: A master pan set before playback, followed by a change while a track is ringing.
- Steps: Start playback, pan across the stereo field and recreate the audio context.
- Result: The post-fader panner feeds both speakers and master meters; its value is clamped and survives recreation.

See [Mixer Smoothing Test Cases](../../test-cases/audio/30-mixer-smoothing.md) for target changes and queued notes.
