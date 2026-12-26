# Glossary

## PPQN

Pulses per quarter note (PPQN) specifies how many MIDI ticks make up one quarter note. Changing the time signature leaves this resolution unchanged. See `ticksToSeconds` and `secondsToTicks` in `src/domain/timing/timingConversions.ts` and the [meter independence cases](testing/test-cases/timing/10-meter-independent-timing.md).

## Mixer Target

- Definition — The last requested linear gain or stereo pan for a track or the master, used to control a settling AudioParam.
- Code — `TrackAudioNodes.volumeTarget`, `TrackAudioNodes.panTarget`, `AudioEngine.updateMasterVolume`, `AudioEngine.updateMasterPan`.

## Unscheduled Tail

- Definition: Playback events with an onset at or after the exclusive end of the last submitted lookahead window.
- Code: `PlaybackController.refreshEditedEvents`.

## Project

- Definition: The editable arrangement containing tracks, parts, MIDI notes and timing information.
- Code: Project state, MIDI import and export modules under `src/core/midi/`.
- Related documentation: [Project Save and Load](specs/app/30-project-save-load-specification.md).

## Channel Setup

- Definition: The program, bank select, CC7 and CC10 that a MIDI channel has at its first note. Import moves them to the track, and export writes them at tick 0.
- Code: `ChannelSetup`, `Track.midiProgram`, `Track.midiMix`, `src/core/midi/channelSetup.ts`
- Avoid: using "instrument" for the MIDI program; "instrument" is the sound this app plays.

## Pitch Bend

- Definition: A 14 bit pitch change of one MIDI channel, stored on a part with the part relative tick. 8192 is no change.
- Code: `MidiPitchBend`, `MidiPart.pitchBends`, `src/domain/pitchBend.ts`

## Project Folder

- Definition: The folder that holds one saved project: `project.json`, `song.mid` and the sound files under `audio/`. A zip file with the same content is its form in browsers that cannot save to a folder.
- Code: `SongFolder`, `writeSong` in `src/core/songStorage/`.
- Related documentation: [Project Save and Load](specs/app/30-project-save-load-specification.md#song-folder).
- Avoid: "song folder" in user interface text; the interface says "project".

## Sound Asset

- Definition: One sound file of a project, with a fixed ID. It is never rewritten. A listed asset without data is missing.
- Code: `ProjectAudioFile`, `Project.audioFiles`, `src/core/sounds/soundStore.ts`.
- Related documentation: [Sound Files](specs/app/30-project-save-load-specification.md#sound-files).
- Avoid: "sample" for this file. Samples are the recorded instrument sounds bundled with the app.

## Part Time Mapper

- Definition: The editor's bidirectional conversion between ticks relative to a MIDI part and elapsed seconds since its absolute start.
- Code: `createPartTimeMapper` in `src/domain/timing/partTimeMapper.ts`.

## Project Todo

- Definition: One item of the task list stored in a project file. The list is never shared with a collaboration room.
- Code: `Project.todos`, `ProjectTodo`, `src/store/actions/todoActions.ts`.
- Related documentation: [Project Todo](specs/app/80-project-todo.md).
- Avoid: "task" and "note" for this item. A note is a MIDI note.

## Recovery Copy

- Definition: The automatic local copy of unsaved project content, offered at a later start after the page that wrote it is closed. It is not a saved file or a cloud save.
- Code: `src/core/recovery/`.
- Related documentation: [Project Recovery](specs/app/70-project-recovery.md).
- Avoid: "autosave" and "backup" for this copy.

## Host Token

- Definition: The per-room credential used by a hosting client for room management and re-registration.
- Code: `hostTokenStore`, `SignalingClient`.
- Notes: Distinct from the signed-in account session and its CSRF token.
- Related documentation: [Collaboration Contract](specs/collaboration/13-server-api.md).

## Lookahead Ledger

- Definition: The multiset of still-future note onsets already handed to the audio engine. An edit keeps matching voices and cancels only removed future voices.
- Code: `PlaybackController.reconcileFutureVoices`.

## Instrument

- Definition: The sound assigned to a track. The project stores a string ID: `piano` and `drum` select recorded samples; the other IDs in the instrument table select synthesizer presets. An ID this version does not know plays as Piano and is saved unchanged; `audio` marks a silent audio track.
- Code: `Track.instrument`, `INSTRUMENTS` and `resolveInstrument` in `src/core/audio/instruments.ts`.
- Related documentation: [Instruments](specs/audio/50-instruments.md).

## Synth Voice

- Definition: The oscillators, low-pass filter and volume envelope, plus any FM modulator, vibrato LFO or noise source, created for one synthesized note. A chord creates a separate voice for each note.
- Code: `startSynthVoice` in `src/core/audio/synthVoice.ts`.
- Related documentation: [Instrument Scenarios](testing/test-cases/audio/50-instruments.md).

## Commit Tree

- Definition: The Git snapshot containing all tracked file paths, contents and modes for a commit.
- Notes: A commit ID also depends on its parents, message and identity metadata. A changed commit ID alone does not imply changed application code.
- Related documentation: [History Integration](guides/10-history-integration.md).

## Example

- Input: A project shared by a host with a stored room credential.
- Steps: The host re-registers its room through `SignalingClient` using the host token.
- Expected result: The existing room can be reused subject to the server contract without treating the token as an account session.

## Feedback Composer

An in app writing dialog that posts a public comment with the canonical product identity. Opening it keeps the current app screen in place.

## Stop Generation

- Definition: A counter in the audio engine that increases on every stop, seek, full schedule rebuild and dispose. Work started before the increase, such as a note waiting for its sample to load, is discarded when the counter has changed.
- Code: `AudioEngine.stopGeneration`, `AudioEngine.stopAll()`, `AudioEngine.invalidatePendingSampleRetries()`, `AudioEngine.scheduleAfterSampleLoad()`, `PlaybackController.resetSchedule()`.
- Related documentation: [Playback Lifecycle Scenarios](testing/test-cases/audio/40-playback-lifecycle.md).

## Demo Project

- Definition: The sample MIDI project loaded into an empty project when the web app starts. It is never applied after the user has changed the project.
- Code: `loadDemoProject` in `src/core/demo/demoProject.ts`, used by the startup effect in `src/pages/DawPage.tsx` and by File, New.
- Avoid: "default project" (the empty project with one track is the default).
- Related documentation: [Demo Project Loading Scenarios](testing/test-cases/startup/10-demo-project-loading.md).
## Compiled Tempo Map

- Definition: Immutable tick and elapsed-time segment starts with per-segment rates, derived from tempo event values and PPQN for repeated playback/editor lookups.
## Track Gate

- Definition: A post-effect gain node that controls a track's audibility without changing its fader or stopping unrelated voices. Both the track meters and the master bus follow it.

## Document generation

A local identity for the currently installed document. Native quick-save destinations are valid only for the generation that acquired them.

## Note patch

An ordered batch of checked note-array splices representing one compound edit or history action.

## Sync frame

One ordered transport message carrying a byte slice of a logical collaboration message. Receivers dispatch the logical message after complete reassembly.

## Color token

- Definition: A named CSS custom property with a dark value and a light value. Components refer to it instead of a raw color.
- Code: `src/styles/theme.css`.
- Related documentation: [Color Theme](design/app/60-color-theme.md).

## Scheduling Lateness

- Definition: How far a note's planned start lies before `AudioContext.currentTime` at the moment its source is scheduled. Zero for notes scheduled ahead of time.
- Code: `summarizeWindow` in `scripts/benchmarks/stats.ts`.
- Related documentation: [Running Benchmarks](guides/40-running-benchmarks.md).

## Active Source

- Definition: An audio buffer or oscillator source that has been started and has not ended yet, including sources scheduled for the future.
- Code: `scripts/benchmarks/probe.js`.

## Resize Handle

- Definition: The zone at each end of a note in the MIDI editor where a press changes the note length instead of selecting or moving it.
- Code: `findResizeHandle` in `src/components/MidiEditor/MidiEditorCalculations.ts`.
- Related documentation: [Note Press Zones](specs/editor/30-midieditor.md#note-press-zones).

## Song Range

- Definition: The optional start and exclusive end in song position, stored in bars, shared by looping and partial MIDI export.
- Code: `SongRange`, `readSongRange`, `setSongRange`, `Project.exportRangeMeasureStart`.
- Avoid: "locator range", "export range".
- Related documentation: [Loop Playback](specs/audio/60-loop-playback.md).

## Loop Pass

- Definition: One traversal of the song range during looping, counted from zero.
- Code: `LoopPosition`, `locateInLoop`.

## Draw Tool

- Definition: The tool that creates a part by dragging in the arrangement and a note by clicking or dragging in the piano roll. It is separate from the split and merge cursor modes.
- Code: `drawTool` in `src/store/noteToolStore.ts`.
- Avoid: "pencil mode" in UI text (the button reads Draw).
- Related documentation: [First Song](specs/app/90-first-song.md#draw-tool).

## Note Length

- Definition: The length given to a note created by a double-click or the draw tool: 1/4, 1/8, 1/16, 1/32 or the last used one.
- Code: `noteLengthTicks` in `src/store/noteToolStore.ts`.
- Related documentation: [First Song](specs/app/90-first-song.md#note-length).

## Edit Gesture

- Definition: One continuous user change of a value, such as a fader drag or wheel steps less than a second apart. It is one undo step.
- Code: `src/store/actions/userEdits.ts`.
- Related documentation: [Undo History](specs/app/95-undo-history.md).

## Internal Clipboard

- Definition: The copy of parts or notes kept inside the app. It is separate from the system clipboard used by text fields.
- Code: `src/store/actions/clipboardActions.ts`.
- Related documentation: [Clipboard](specs/editor/50-clipboard.md).

## Take

- Definition: The notes and sustain ranges collected during one recording, stored in the project when the recording ends.
- Code: `NoteTake`, `commitTake`.
- Related documentation: [MIDI Keyboard and Recording](specs/audio/70-midi-keyboard-recording.md).

## Count In

- Definition: One bar of metronome clicks before the song starts for a recording.
- Code: `CountIn` in `PlaybackController.start`.

## Live Voice

- Definition: A track voice that lasts while a MIDI key or the sustain pedal holds it.
- Code: `AudioEngine.playLiveNote`, `LivePlayer`.
- Avoid: "preview", which is the short sound of the editor keyboard.

## Recording Source

- Definition: What a recording captures, behind the start and finish steps shared by every kind of recording. MIDI notes are the only source today.
- Code: `RecordingSource`, `MidiRecorder`.

## Buffer Size

- Definition: The latency preference given to the audio context, chosen in samples and stored in the song. It is not the render block size.
- Code: `ProjectSettings.audioBufferSize`, `getLatencyHintSeconds`.
- Avoid: "BUF".
- Related documentation: [Audio Settings](specs/audio/80-audio-settings.md).

## Heard Position

- Definition: The song position that is coming out of the speakers now. The playhead shows it, later than the scheduled position by the output delay.
- Code: `getAnchorHeardDelaySeconds`.
- Related documentation: [Audio Settings](design/audio/80-audio-settings.md).

## Recording Offset

- Definition: The time by which a sound recording is moved to line up with what the player heard, made of an automatic value and a manual correction.
- Code: `getRecordingOffsetSeconds`.
- Related documentation: [Audio Settings](specs/audio/80-audio-settings.md).

## Presence

- Definition: The name, selected track and edited part of each participant of a room. It is sent between peers and is not part of the song.
- Code: `PresenceSession`, `PresencePeer`, `presence`, `presence-roster`.
- Related documentation: [Room Help](specs/collaboration/30-room-help.md).

## Display Name

- Definition: The name a user chooses to show in rooms. It is stored on the computer and is empty by default.
- Code: `getDisplayName`, `setDisplayName`.
- Avoid: "account name", "user name".

## Audio Track

- Definition: A track that holds audio clips instead of MIDI parts. A track without a kind is an instrument track.
- Code: `Track.kind`, `isAudioTrack`.
- Related documentation: [Audio Tracks](specs/audio/90-audio-tracks.md).

## Audio Clip

- Definition: A placement of a range of one sound asset on an audio track. Its start is a musical position and its length is real time.
- Code: `AudioClip`, `Project.audioClips`, `src/domain/audio/audioClips.ts`.
- Related documentation: [Audio Tracks](specs/audio/90-audio-tracks.md#model).
- Avoid: "part" for this item. A part holds MIDI notes. "region" and "sample".
