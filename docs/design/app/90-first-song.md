# First Song Design

- Input: Lane and piano roll pointer events, the File menu, MIDI files, keyboard events.
- Output: Parts and notes in the project store, a new project, dialogs and editor views.
- Code: `src/components/EventDisplay/`, `src/components/MidiEditor/`, `src/store/noteToolStore.ts`, `src/store/newProject.ts`, `src/core/demo/demoProject.ts`, `src/core/midi/importPlan.ts`, `src/components/Toolbar/SaveLoadButtons.tsx`, `src/components/Toolbar/ImportTracksDialog.tsx`, `src/components/Help/`, `src/pages/DawPage.tsx`.
- Spec: [First Song](../../specs/app/90-first-song.md).
- Architecture: [Overview](../../architecture/10-overview.md).
- Scenarios: [First Song](../../testing/test-cases/app/90-first-song.md).

## Part Creation

`calculateBarPart` in `EventDisplayCalculations.ts` turns one or two ticks into a whole bar range and clips it to the free gap around the first tick. It returns null when the first tick is inside a part. The lane double-click and the Draw drag both use it, so the drag preview shows the range that is created.

## Draw Tool And Note Length

`noteToolStore` holds the draw tool flag, the chosen length and the last used length. It is apart from the cursor mode, so holding Alt for a temporary split does not drop the tool. Choosing the tool clears the cursor mode, and choosing a cursor mode turns the tool off.

`pencilNoteRange` snaps the start to the chosen length, at most one beat, when quantize is on. A drag sets the end.

## Editor View

`DrumKeys` replaces the piano keys for a drum track. Names are keyed by the sample file in `DRUM_SAMPLE_MAP`, so a key that borrows a sample shows the name of the sound it plays. `initialScrollTop` picks the vertical position once for each opened part.

## New Project

`createEmptyProject`, `createBandProject` and `loadDemoProject` build a project which goes through the same `setProject` path as opening a file. The new document generation clears the history, detaches the quick save destination and starts a new recovery copy. The startup demo uses `loadDemoProject` too. Locators are left as they are, the same as when a file is opened.

## Track Selection On Import

When a file has more than `MAX_TRACKS` tracks, `ImportTracksDialog` collects up to ten track IDs and `selectImportTracks` keeps those tracks and their parts. The result continues through the usual open or merge dialog. Merging into a project without enough free tracks still fails with a message.

## Shortcut Window

`ShortcutsHelp` renders `SHORTCUT_GROUPS`. While it is open a capture listener keeps keys from the editor handlers. The global shortcut hook also ignores keys from inside an `aria-modal` dialog.

## Toolbar Menus And Keyboard Scope

`useHoverMenu` keeps a menu closed, open by hover or pinned. A click pins it, so the hover that came first is not toggled away. A mouse or touch click also drops focus from the button, so Space still plays. The menu container carries `data-own-keyboard`, which lets Enter and Space reach its buttons.

The `2` and `?` handlers use `ownsKeyboard` and `isModalOpen` from `src/utils/keyboardScope.ts`.

## Scenario

- Input: A drum track with a part from tick 2880 to 4800 in 4/4 at 480 PPQN.
- Steps: Double-click the lane at tick 2000. The bar of that tick is 1920 to 3840 and the free gap ends at 2880.
- Result: A selected part from tick 1920 to 2880.
