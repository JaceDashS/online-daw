# Project Todo Design

- Input: Todo panel actions, loaded project files and the collaboration role.
- Output: `Project.todos`, one `todos` project event per real change, and the Todo tab of the Inspector.
- Code: `src/domain/todos.ts`, `src/store/actions/todoActions.ts`, `src/store/projectState.ts`, `src/store/projectEvents.ts`, `src/core/sync/SyncManager.ts`, `src/core/sync/collaborationSession.ts`, `src/core/sync/CollaborationManager.ts`, `src/components/Inspector/Inspector.tsx`, `src/components/Inspector/InspectorTabs.tsx`, `src/components/Inspector/TodoPanel.tsx`, `src/store/uiStore.tsx`, `src/utils/keyboardScope.ts`.
- Spec: [Project Todo](../../specs/app/80-project-todo.md).
- Architecture: [Overview](../../architecture/10-overview.md).
- Scenarios: [Project Todo](../../testing/test-cases/app/80-project-todo.md).

## Data Flow

Actions never mutate the existing array or item. They assign a new array to the current project object and publish `{ type: 'todos' }`. The recovery writer and the file save both read that project object, so they need no Todo code.

```mermaid
flowchart LR
    P[Todo panel] --> A[todoActions]
    A --> S[Project todos]
    A --> E[todos event]
    E --> R[Recovery change detector]
    E --> P
    S --> F[Saved file and recovery copy]
```

## Loading

`setProject` repairs the list with `repairTodos` after validation succeeds, so a broken list never rejects a project and a rejected project stays untouched. `checkLoadableProject` does not repair, because a repair during the recovery check would hide the warning of the later load.

## Event Subscribers

| Subscriber | Effect of a `todos` event |
|---|---|
| `recoveryChangeDetector` | Counts it as a user edit, except on a collaboration guest |
| `DawPage` demo loader | Counts it as a change, so a late demo song does not replace the edit |
| `SyncManager` | Sends nothing |
| `PlaybackController`, `MasterChannel`, `useArrangementTiming`, `usePruneStaleSelection` | Return early |
| `Inspector`, `TrackList`, `MeasureRuler`, `MidiEditor`, `useMidiEditorData`, `useEventDisplayData`, `DawPage` tempo state | Ignore it through their type filters |

A new subscriber that reacts to every project event must decide what `todos` means for it.

## Room Sessions

`SyncManager.serializeProject` deletes `todos`. A `SyncManager` lives for one room session and is reused by peer reconnects and state requests. Its `hasHostBaseline` flag is false until the first host project is applied. `applyProjectState` always drops the incoming list, then keeps the local list only when the flag is already true.

The panel learns about joining and leaving through `subscribeRoom`. `CollaborationManager` routes every room code assignment through a setter that calls `notifyRoomChange`.

## Panel And Focus

- Both tab panels stay mounted and the inactive one is `hidden`, so the filter and unsent text survive a tab switch. The chosen tab is `inspectorTab` in the UI store, so it survives hiding the Inspector.
- Rows are memoized and their handlers are stable, so typing does not render 500 rows again. Rows use `content-visibility`.
- Moving, deleting and hiding rows set a pending focus target that a layout effect applies after the list is rendered.
- Buttons at the ends of the list use `aria-disabled`, because a focused button that becomes `disabled` loses the focus.
- The tab list and the Todo tab panel carry `data-own-keyboard`. `handleTransportKey`, `useKeyboardShortcuts` and `useMidiEditorKeyboardShortcuts` ignore keys from inside it. The other global handlers already skip inputs and buttons.

## Representative Scenario

- Input: Items `a`, `b`, `c` where `b` is done, with the Open filter.
- Steps: Move up on `c`. The visible neighbour is `a`, so `moveTodo('c', 'a')` places `c` at the position of `a`.
- Result: The stored order is `c`, `a`, `b` and no `updatedAt` changes.
