# Editor Rendering Scenarios

- Code: `src/hooks/useMidiEditorData.ts`, `src/components/MidiEditor/MidiEditor.tsx`, `src/components/MidiEditor/NoteLayer.tsx`, `src/components/EventDisplay/MeasureRuler.tsx`, `src/components/TrackList/TrackList.tsx`.

## Clip Resized While The Editor Is Open

- Input: An open MIDI editor for a 4-bar part. The part is resized to 8 bars in the arrangement view (or by a collaborator or undo).
- Steps: `updateMidiPart` changes `durationTicks` on the same part object and emits a `midiPart` event. `useMidiEditorData` increments its update counter, and `partDuration` is recalculated.
- Result: The editor content width grows to 8 bars without reopening the editor.

## Tempo Or Time Signature Changed While The Editor Is Open

- Input: An open MIDI editor with notes. BPM changes from 120 to 60.
- Steps: The `bpm` event increments the update counter in `useMidiEditorData`. Note timings in the hook and in `MidiEditor` are recalculated.
- Result: Note positions and the part width match the new tempo, consistent with the arrangement view and playback.

## Editor Ruler Leaves The Arrangement Scrollbar Alone

- Input: The arrangement view scrolled to the right. The MIDI editor is opened, zoomed and closed.
- Steps: The editor renders `MeasureRuler` with `ownsTimelineScrollbar={false}`, so it does not resize, scroll or restyle `#timeline-scrollbar`.
- Result: After closing the editor, the arrangement scroll range, position and scrollbar style are unchanged.

## Identical Notes Keep Distinct Keys

- Input: Two notes with the same start tick, pitch and length (a unison on two channels, or an in-place duplicate).
- Steps: `NoteLayer` builds the key from start, pitch and length and appends `#1`, `#2` and so on for repeated combinations.
- Result: React reports no duplicate keys. Moving one of the notes leaves no stale or ghost note element.

## Track Resize Interrupted By Unmount

- Input: A track height drag in progress. The window is resized past the layout breakpoint so the track list unmounts, or the window loses focus before mouse release.
- Steps: The track list's unmount cleanup, or the `blur` handler, removes the document `mousemove` and `mouseup` listeners.
- Result: No listener keeps changing a detached row, and no console errors appear. A pending editor scroll update frame is also cancelled when the MIDI editor unmounts.
## Note crossing an imported tempo change

- Input: 480 PPQN, 120 BPM until tick 960 then 60 BPM, part starting at tick 720, note from relative tick 120 to 600.
- Steps: Open the part at 100 pixels/second, select the note and drag its right edge.
- Result: The note starts at x=12.5 with width 87.5 px. Its original right edge maps to relative tick 600; resizing keeps the left edge fixed.
## Editor beat alignment

- Input: The tempo-changing fixture above; the part starts between two quarter-note beats.
- Steps: Quantize a note or CC64 range near relative time 1.2 seconds.
- Result: The endpoint lands on the beat at 1.25 seconds in the editor ruler, piano roll and controller lane.
## Arrangement clip thumbnails

- Input: The note crossing a tempo change described above.
- Steps: View it in the arrangement, then move/copy across the tempo boundary and trim the left side.
- Result: At 100 px/s the original thumbnail starts at 12.5 px and spans 87.5 px. Ghosts use the drop position's tempo; left trim clips the note without moving its absolute onset.

## Move and resize after a tempo change

- Input: PPQN 480, 120 BPM changing to 60 BPM at tick 960. A clip starts at tick 1920 with a one-beat note at relative tick 480.
- Steps: Open the piano roll, select the note, move it one beat right, then drag its right edge one beat farther. Reload the serialized project.
- Result: The note starts two seconds into the clip and lasts two seconds, both before and after reload. Playback starts it at project time five seconds. Regression: `scripts/store-tests/index.ts`.
## Structural undo

- Input: A loaded clip with notes and pedal events but no editor undo entries.
- Steps: Delete the clip, undo, change a velocity, redo the deletion and undo it again.
- Result: Each restoration uses the actual contents captured at the corresponding deletion.
## Undo scope after loading another project

- Input: Projects A and B reuse a clip ID; A has a pending drag history entry.
- Steps: Open B before that entry flushes, then undo.
- Result: Neither the deferred drag nor A's editor history changes B. Refreshing the same project preserves undo.
## Track ownership after replay

- Input: A clip on track A moved to B in a single or batch edit.
- Steps: Undo, inspect both tracks, then redo.
- Result: Only the current owner lists the clip. Pedal changes undo independently of note contents.
## Combined sustain lane

- Input: Overlapping pedal ranges on MIDI channels 2 and 5, including a down event with no release.
- Steps: Open the editor, move one range and undo.
- Result: Opening does not edit the project. Edits retain raw channel and value; untouched ranges (including missing releases) stay intact. New ranges use the first existing pedal channel, or channel 0.
## Left trim and independent editor undo

- Input: A part starts at 480, with a note at absolute 720 and pedal at 680.
- Steps: Trim to 600, edit the note, undo the trim, then undo the note edit.
- Result: The trim preserves both absolute event positions; its undo preserves the intervening note edit until note undo restores tick 720.
## Unisons and noncontiguous merge

- Input: Two overlapping Cs with another pitch between their array positions, or two coincident notes on different channels.
- Steps: Merge the same-channel Cs, undo/redo; separately add and undo a different-channel unison.
- Result: The unrelated note retains its original position and both merge endpoints survive. Undo removes only the inserted occurrence; mismatched history preconditions leave notes unchanged.

## Saving a replacement document

- Input: Document A has a native save destination.
- Steps: Import MIDI B as a new document, then choose Save.
- Result: Save As opens for B. Merging MIDI into A instead retains A’s destination.
- Test: `scripts/unit-tests/project-file-tests.ts` checks the toolbar’s bound destination after both operations.

## Reopening a desktop project

- Input: A JSON project containing a Unicode name and a sibling MIDI filename.
- Steps: Open the project in its original directory, then save.
- Result: The name survives decoding and the companion resolves inside that directory on Windows and POSIX.

## Merging trimmed clips

- Input: Two disjoint clips with notes crossing both trim edges and one wholly hidden note.
- Steps: Merge the clips, export MIDI, undo and redo.
- Result: Playback and exported note events stay identical. Undo restores hidden source data.

## Unavailable recording control

- Input: The transport is visible and playback is stopped.
- Steps: Inspect Record, press R or Shift+R, then press Space outside a text field.
- Result: Record is disabled with an accessible explanation. R is available for typing and Space still toggles playback.
- Test: `scripts/unit-tests/transport-control-tests.ts`

## Lane Lookup By Pitch

- Input — 128개 레인 목록과 음높이 (범위 밖의 -1, 128 포함)
- Steps — `findLaneByPitch()`로 레인을 찾는다.
- Result — 같은 음높이의 레인을 돌려주고, 범위 밖이면 `undefined`다.
- Test — [Timeline UI unit tests](../../../../scripts/unit-tests/timeline-ui-tests.ts)
