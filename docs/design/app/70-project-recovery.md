# Project Recovery Design

- Input: Project store events, explicit file saves, the collaboration role, and copies left by closed pages.
- Output: Recovery copies in IndexedDB and the recovery dialog.
- Code: `src/core/recovery/`, `src/components/Recovery/RecoveryDialog.tsx`, `src/main.tsx`, `src/pages/DawPage.tsx`, `src/store/projectState.ts`, `src/components/Toolbar/SaveLoadButtons.tsx`, `src/components/Toolbar/projectFiles.ts`, `src/components/Toolbar/transportKey.ts`.
- Spec: [Project Recovery](../../specs/app/70-project-recovery.md).
- Architecture: [Overview](../../architecture/10-overview.md).
- Scenarios: [Project Recovery](../../testing/test-cases/app/70-project-recovery.md).

## Flow

`startProjectRecovery` runs in `main.tsx` before the first render, so it subscribes before any edit. The change detector turns store events into edits. The writer waits for a quiet period and writes a copy. At the next start `RecoveryDialog` asks the offers module for copies whose page is closed.

```mermaid
flowchart LR
    E[Store events] --> D[Change detector]
    D -- edit or replacement --> W[Writer]
    S[File save succeeded] --> W
    W --> DB[(IndexedDB)]
    DB --> O[Offers at start]
    P[Page presence] --> O
    O --> UI[Recovery dialog]
    UI -- Recover --> SP[setProject] --> D
```

| Module | Role |
|---|---|
| `recoveryChangeDetector.ts` | Filters store events down to user edits |
| `recoveryWriter.ts` | Debounce, save tokens, failure notice, one copy per document |
| `recoveryRecords.ts` | Header and note chunks |
| `recoveryStore.ts` | IndexedDB transactions |
| `pagePresence.ts` | Which pages are still open |
| `recoveryOffers.ts` | Startup scan, pruning, fallback |
| `projectRecovery.ts` | Wiring and the dialog state |

## Change Detection

An edit is any project, track, part or note event, including [`todos`](80-project-todo.md), except:

- Events published inside `setProject` (`isReplacingProject()`). A new document generation is reported as a replacement instead.
- `locator` events.
- `bpm` and `timeSignature` events that leave the first tempo and meter events unchanged.
- Volume and pan changes while the party time animation runs.
- Everything while this page is a collaboration guest (in a room and not the host).
- Work wrapped in `loadWithoutEdits`, which the demo loader uses.

Undo, redo and remote changes received by a host publish the same events, so they count.

## Documents And Copy IDs

Each page load has a random page ID. Each document, meaning the content between two project replacements, has the copy ID `<pageId>.<n>`. Opening a file or joining a room therefore never writes over the earlier copy. Before switching, the writer stores the unstored changes of the old project object.

## Storage Layout

Database `online-sequencer-recovery`, version 1, object store `records` with out of line array keys `[copyId, sequence, index]`.

| Index | Value |
|---|---|
| 0 | `formatVersion`, `projectName`, `savedAt`, `trackCount`, `noteCount`, `chunkCount`, `project` with empty `notes` and `controlChanges` |
| 1 and up | `segments`, each a slice of one part array, 2000 items per chunk at most |

A write is one `readwrite` transaction with strict durability. It puts every record under a new sequence and deletes the sequences older than the last committed one, so two good generations remain and an abort changes nothing. Each `put` is issued from the previous request's success callback, which spreads the structured clones over separate tasks. The snapshot is taken first: tracks, timing and part objects are copied, and note arrays are sliced, because note objects are replaced and never edited in place.

## Timing

A write starts 1000 ms after the last edit (`RECOVERY_DEBOUNCE_MS`) and at the latest 5000 ms after the first unstored edit (`RECOVERY_MAX_WAIT_MS`). `visibilitychange` to hidden writes at once. `beforeunload` issues all requests in one task and commits, replacing a half finished write. `pagehide` does the same unless `beforeunload` already began a write of the same content. The browser does not promise that such a write completes: with `pagehide` alone, 3 of 70 reloads right after an edit lost it; with `beforeunload` first, 0 of 158 did.

The [measurement](../../benchmarks/40-recovery-save-cost.md) found no block above 1 ms at 100k notes (5.6 ms with the CPU slowed four times), no extra frame gap and no late note. Playback therefore does not limit the interval. The values limit the work that a crash can lose to a few seconds while a continuous drag does not write on every movement. They are a choice, not a measured optimum. The same snapshot as one `put` took 82 ms at 100k notes with the slowed CPU, which is why notes are chunked.

## Failure Handling

The first failed write of a streak shows one toast; a committed write ends the streak. A failed write is not retried on a timer. The next edit, hiding the tab or leaving the page tries again, so an idle page does no work. Opening the database fails after 5 seconds if another connection blocks it.

## Save Tokens

`beginRecoverySave` is called when a save serializes the project. `done` is called only after the JSON file was written or downloaded. If no edit happened since the token, the copy of that document is deleted; otherwise a new copy is written at once.

## Page Presence

A page holds the Web Lock `online-sequencer-recovery:<pageId>` while it lives. At startup the offers module takes the free locks of other pages with `ifAvailable`, which also keeps a second new tab from offering the same copy. It releases them when the dialog flow ends, except the page whose copy was recovered and not yet deleted.

Web Locks need a secure context, so an app served over plain HTTP from another host has none. The fallback asks over a `BroadcastChannel` and treats a page that does not answer within 1 second as closed. A frozen tab, or two tabs started at the same moment, can be misjudged; nothing is overwritten then, but a copy may be offered twice. Electron loads over `file:`, which is a secure context with Web Locks.

## Offers

Copies of other closed pages are sorted by the time in their newest header; all but three are deleted. Only the offered copy is read in full and checked with `checkLoadableProject`, the validation and migration that `setProject` applies. An unreadable newest sequence falls back to the previous one. A header with a higher format version is left alone. Recovering reads the copy again, calls `setProject`, and marks the new document as unsaved; the source copy is deleted after the new copy is committed or the user saves.

## Scenario

- Input: A project with one part is edited, and the browser process is killed 3 seconds later.
- Steps: The writer committed the copy after 1 second. The next start finds the copy, takes the free lock of the dead page and shows the dialog. The user chooses `Recover`.
- Result: The edited project is on screen, a new copy exists under the new page ID and the old one is gone.
