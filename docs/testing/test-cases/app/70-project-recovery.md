# Project Recovery Scenarios

- Spec: [Project Recovery](../../../specs/app/70-project-recovery.md).
- Design: [Project Recovery](../../../design/app/70-project-recovery.md).

Unit tests are in `scripts/unit-tests/project-recovery-tests.ts`, browser tests in `e2e/project-recovery.spec.ts`.

## Nothing To Recover
- Input: A fresh profile, the demo song, an opened file, playback, the MIDI editor and scrolling.
- Steps: Wait longer than the maximum wait and reload.
- Result: Nothing is stored and no dialog appears.
- Test: `e2e/project-recovery.spec.ts` → "offers nothing for a fresh profile, the demo song, an opened file, playback and the locator".

## Real Edits Only
- Input: Note, clip, track, mixer, effect, master, tempo, meter, undo and redo changes; a load, a locator change, an unchanged tempo, the demo song, party time animation.
- Steps: Count the edits the detector reports.
- Result: Only the first group is reported.
- Test: `project-recovery-tests.ts` → "only real edits of the project content are reported".

## Atomic Replace
- Input: Two committed copies, then a write that hits the quota or is aborted halfway.
- Steps: List and read the stored records.
- Result: The earlier copies are unchanged and readable.
- Test: `project-recovery-tests.ts` → "a new copy replaces the old one atomically and keeps exactly the previous good one", "an interrupted write leaves the previous copy readable".

## Write Timing
- Input: No edit, one edit, continuous edits.
- Steps: Advance a fake clock.
- Result: Nothing is written without a change; one write after 1 second of quiet and within 5 seconds of continuous editing.
- Test: `project-recovery-tests.ts` → "writes after a quiet period, within the maximum wait, and never without a change".

## Reload And Keyboard
- Input: An edited QA project.
- Steps: Reload, move focus with Tab, press Space on Recover.
- Result: The dialog shows name and counts, keeps focus inside, Space does not start playback, and the edit is back. The next start offers it again because it was not saved.
- Test: `e2e/project-recovery.spec.ts` → "recovers the edited project after a reload, with keyboard handling, and keeps it until it is stored again".

## Both Themes
- Input: An offered copy in the dark and the light theme.
- Steps: Read the dialog background.
- Result: It follows the theme.
- Test: `e2e/project-recovery.spec.ts` → "shows the dialog in both themes".

## Edit Right Before Reload
- Input: An edit followed by a reload before the debounce elapses, or a tab that becomes hidden.
- Steps: Reload, or dispatch `visibilitychange`.
- Result: The edit is stored.
- Test: `e2e/project-recovery.spec.ts` → "stores an edit that is followed by a reload before the debounce elapses", "stores as soon as the page is hidden".

## Decide Later And Discard
- Input: An offered copy.
- Steps: Press Escape and reload, then press Discard and reload.
- Result: Offered again after Escape; gone after Discard.
- Test: `e2e/project-recovery.spec.ts` → "keeps the copy when the user decides later and drops it after Discard".

## Explicit Save
- Input: An edited project; MIDI export, a successful save, a cancelled save.
- Steps: Read the stored copies.
- Result: Export and cancel keep the copy, a successful save removes it, the next edit starts a new one.
- Test: `e2e/project-recovery.spec.ts` → "removes the copy after a save, keeps it after a MIDI export, and starts a new one on the next edit"; `project-recovery-tests.ts` → "a successful save removes the copy, a failed one changes nothing, the next edit starts again", "a save before the debounce elapses leaves no copy", "a cancelled desktop save never reports success".

## Edit During Save
- Input: An edit made after a save started.
- Steps: The save succeeds.
- Result: The copy holds the later edit.
- Test: `project-recovery-tests.ts` → "edits made while a save runs stay covered".

## Project Replacement
- Input: Unsaved edits, then another file is opened and edited and saved.
- Steps: List the copies.
- Result: The first project keeps its own copy.
- Test: `project-recovery-tests.ts` → "replacing the project flushes the old one to its own copy and the new one does not overwrite it".

## Recovered Source Kept
- Input: A recovered project whose first write fails.
- Steps: Edit again with storage available.
- Result: The source copy stays until the new copy is committed.
- Test: `project-recovery-tests.ts` → "a recovered project keeps its source until it is stored again".

## Two Tabs
- Input: An edited tab and a second tab.
- Steps: Open the second tab, edit in both, close the first, open a third.
- Result: No offer while open, two separate copies, then only the closed tab's copy is offered.
- Test: `e2e/project-recovery.spec.ts` → "leaves the copy of an open tab alone and offers it once that tab is closed".

## Without Web Locks
- Input: A browser without `navigator.locks`.
- Steps: Open a second tab while the first is open, then close the first.
- Result: The copy is offered only after the first tab is closed.
- Test: `e2e/project-recovery.spec.ts` → "uses a channel to leave open tabs alone when Web Locks are missing"; `project-recovery-tests.ts` → "without Web Locks a page that answers on the channel is treated as open", "with Web Locks a page holding its lock is open and a claimed page is not claimed twice".

## Three Newest Orphans
- Input: Five copies of closed pages and one of an open page.
- Steps: Scan at startup.
- Result: Three newest orphans remain and are offered newest first; the open page's copy is untouched.
- Test: `project-recovery-tests.ts` → "offers only closed pages, newest first, and keeps three".

## Corrupt Copy
- Input: A damaged newest copy, then damaged copies with no good generation.
- Steps: Start the app.
- Result: The previous copy is recovered; with none left, one notice and no crash.
- Test: `e2e/project-recovery.spec.ts` → "falls back to the previous copy when the newest one is corrupt, then reports an unreadable one once"; `project-recovery-tests.ts` → "falls back to the previous copy, reports an unreadable one once, and leaves newer formats alone", "a copy that fails project validation is dropped instead of crashing".

## Storage Full Or Missing
- Input: A quota of one byte set through the browser protocol, or no IndexedDB.
- Steps: Keep editing, free the space, fill it again.
- Result: Editing goes on, one notice per failure streak, the last good copy stays.
- Test: `e2e/project-recovery.spec.ts` → "keeps editing when storage is full and reports once per failure streak", "keeps editing without IndexedDB"; `project-recovery-tests.ts` → "reports a storage failure once per streak and keeps trying".

## Page Closed Mid Write
- Input: `pagehide` while a chunked write runs.
- Steps: Flush immediately.
- Result: One complete copy and no notice.
- Test: `project-recovery-tests.ts` → "pagehide replaces a half finished write with one that is complete".

## Leaving Right After An Edit
- Input: An edit less than a second old, then `beforeunload` and `pagehide`.
- Steps: Both events flush immediately; repeat with another edit between them.
- Result: One write for the same content, a new write only for the newer edit.
- Test: `project-recovery-tests.ts` → "pagehide does not restart the write that beforeunload began", `e2e/project-recovery.spec.ts` → "stores an edit that is followed by a reload before the debounce elapses".

## Demo Song Order
- Input: A recovery before the demo song arrives, and a recovered project without clips whose editor is mounted again.
- Steps: Let the demo response arrive, or narrow and widen the window.
- Result: The recovered project stays.
- Test: `e2e/project-recovery.spec.ts` → "keeps the demo song from overwriting a project recovered before it arrives", "does not put the demo song over a recovered project without clips after the editor is mounted again".

## Collaboration Guest
- Input: A guest with an own unsaved copy joins a room; both edit; the guest leaves and edits.
- Steps: Read the copies of both browsers.
- Result: The host stores both edits, the guest's copies do not change while joined or on leaving, and the later edit adds a second copy.
- Test: `e2e/project-recovery.spec.ts` → "does not store the host project for a guest and keeps the own copy of the guest".

## Killed Browser Process
- Input: A persistent profile with an edited project.
- Steps: Kill the browser process without closing it, then start it again.
- Result: The project is offered and recovered.
- Test: `e2e/project-recovery.spec.ts` → "recovers after the browser process is killed".

## Desktop Window
- Input: The packaged desktop app (`electron-builder --dir`) with a temporary `--user-data-dir` and `APPDATA`.
- Steps: Edit, kill the process tree, start again and recover; edit and close the window at once; cancel Save As, save as, quick save. Native dialogs are replaced in the main process.
- Result: The copy survives the kill and the close, a cancel keeps it, both saves remove it and no dialog follows. Verified by hand with a temporary script; CI does not run it.
