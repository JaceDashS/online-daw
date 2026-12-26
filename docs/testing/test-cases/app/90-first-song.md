# First Song Scenarios

- Design: [First Song](../../../design/app/90-first-song.md)
- Spec: [First Song](../../../specs/app/90-first-song.md)

## Eight Bar Loop From New

- Input: A fresh web session.
- Steps: Choose File, New, Drums + Bass + Lead, turn on Draw, open each part and click one note in each of the 8 bars, then press Play.
- Result: Three parts with 8 notes each play.
- Test: `e2e/first-song.spec.ts`, "an 8 bar loop can be made from New with visible controls only".

## Bar Part By Double Click

- Input: An empty track, and a part that covers part of a bar.
- Steps: Double-click an empty place of the lane, then double-click the new part.
- Result: One selected bar part at that bar without overlap. The second double-click opens the editor.
- Test: `timeline-ui-tests.ts`, "a new part fills whole bars and never overlaps another part". `e2e/first-song.spec.ts`, "double-click on an empty lane adds a selected one bar part without overlapping".

## Draw Tool Drag

- Input: An empty track.
- Steps: Press 2, drag over three bars, press 1 and drag over an empty place.
- Result: One three bar part. The pointer drag adds nothing.
- Test: `e2e/first-song.spec.ts`, "the draw tool drags parts over bars and keeps the other gestures".

## Chosen Note Length

- Input: A new part and the length 1/16.
- Steps: Double-click a note in, draw a long note, choose Last used and click with Draw.
- Result: The first note is 1/16, the drawn note follows the drag, the last note matches the drawn one.
- Test: `timeline-ui-tests.ts`, "the pencil snaps to the chosen length and a drag sets the length". `e2e/first-song.spec.ts`, "new notes take the chosen length and a pencil drag sets it".

## Drum Keys And Opening View

- Input: An empty drum part, an empty lead part and a part with notes.
- Steps: Open each part.
- Result: Drum names and silent keys on the drum part with the kick in view, C4 in view on the lead part, the notes in view on the third.
- Test: `timeline-ui-tests.ts`, "the piano roll opens at the notes, the drum range or C4". `e2e/first-song.spec.ts`, "a drum part names its keys, marks silent ones and opens on the drum range" and "the piano roll opens at the notes of the part or around C4".

## New Project With Unsaved Work

- Input: A project with parts.
- Steps: Choose File, New, Empty and cancel. Choose it again and confirm, then undo.
- Result: Cancel keeps the project. Confirm gives one empty track, and undo brings nothing back.
- Test: `e2e/first-song.spec.ts`, "New starts fresh and asks before replacing work".

## New Project In A Room

- Input: A collaboration room with a host and a guest.
- Steps: Choose each entry under File, New on both sides.
- Result: The warning used for opening a project appears every time and the song stays.
- Test: `e2e/collaboration.spec.ts`, "refuses every File, New entry for the host and the guest of a room".

## Import With Thirteen Tracks

- Input: A MIDI file with 13 tracks.
- Steps: Import it, drop the first track, pick the thirteenth and confirm.
- Result: 10 tracks, the chosen ones. No more than 10 can be checked.
- Test: `e2e/first-song.spec.ts`, "a file with more than 10 tracks asks which ones to import".

## Default Track Height

- Input: A new track.
- Steps: Look at its header.
- Result: The instrument selector is fully visible.
- Test: `e2e/first-song.spec.ts`, "a new track shows its instrument selector at the default height".

## Bottom Bar With Ten Tracks

- Input: Ten tracks.
- Steps: Scroll the lanes to the end.
- Result: The bottom bar never covers the track list and the last track is fully above it.
- Test: `e2e/first-song.spec.ts`, "the bottom buttons never cover the track list".

## Shortcut Window

- Input: The open app.
- Steps: Open the window with the button, press Q, press Escape, press `?`.
- Result: Q does nothing while the window is open, and both ways open it.
- Test: `e2e/first-song.spec.ts`, "the shortcut list opens from the button and the ? key".

## Toolbar Menus

- Input: The open app, with a mouse, a keyboard and a touch screen.
- Steps: Hover and click File and Collaboration, click again, and try Enter, Space, Escape and a press outside.
- Result: A clicked menu stays open, and each closing way closes it.
- Test: `e2e/first-song.spec.ts`, "the File and Collaboration menus open by click, keyboard and touch" and "a tap opens the File and Collaboration menus and a second tap closes them".

## Keys In Owned Areas

- Input: Focus in the Todo tab or a text field, or an open save dialog.
- Steps: Press 2 and `?`.
- Result: The draw tool and the shortcut window do not change.
- Test: `e2e/first-song.spec.ts`, "the new keys stay out of the Todo tab, text fields and open dialogs".

## Desktop Demo Song

- Input: The built app opened from `dist/index.html` over `file://` in Electron with the preload script.
- Steps: Choose File, New, Demo song.
- Result: The demo tracks and parts appear with no load error.
