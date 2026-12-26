# Rooms That Explain Themselves

- Input: room errors, the page address, the display name, the selected track and the edited part.
- Output: help texts, clipboard text, the peer roster and the marks.
- Related code: [presence.ts](../../../src/core/sync/presence.ts), [joinRefusal.ts](../../../src/core/sync/joinRefusal.ts), [inviteLink.ts](../../../src/core/sync/inviteLink.ts), [displayName.ts](../../../src/utils/displayName.ts), [usePresence.ts](../../../src/hooks/usePresence.ts), [RoomPanel.tsx](../../../src/components/Toolbar/RoomPanel.tsx), [PeerMark.tsx](../../../src/components/PeerMark/PeerMark.tsx).

## Join Refusals

`getRoomRefusal` reads the `status`, `allowJoin`, `participantCount` and `maxParticipants` fields of the room lookup before a join. A rejected WebSocket `join` becomes `JoinRejectedError`, which keeps the server message and the room fields. `describeJoinError` turns these and the codes of `RoomApiError` into the texts in the specification.

## Invitation Link

`captureInviteCode` runs in `main.tsx` before the router, keeps a four digit code in memory and removes the parameter with `history.replaceState`. `CollaborationButtons` starts in the joining state while a code is pending and clears it on join or cancel.

## Presence

`PresenceSession` belongs to `CollaborationManager` and uses the store events of the room, not the sync messages of the song. A guest sends `presence` to the host after each project snapshot and on change. The host keeps the roster, gives each guest the lowest free number, remembers it for the room and sends `presence-roster` to all guests. Sends are limited to one per 300 ms and skipped when nothing changed. The message formats are in the [protocol](../../specs/collaboration/12-protocol.md#presence-messages).

```mermaid
flowchart LR
    A[Guest name or place] -->|presence| H[Host roster]
    H -->|presence roster| B[All guests]
    H --> C[Panel and marks]
    B --> C
```

A guest hides the others' marks while its host link is down. The host removes a guest on `participant-left`, a failed or closed peer connection and a kick, and clears the old place when a new `state-request` arrives.

## Colors

The theme variables `--peer-color-1` to `--peer-color-4` color the host and the three guest numbers in both themes.

## Scenario

- Input: A guest selects another track while the host is editing a part.
- Steps: The guest sends `presence`; the host updates the roster and sends it back to everyone.
- Result: The host sees the guest's mark on the new track, and the guest sees the host's mark on the part.

[Specification](../../specs/collaboration/30-room-help.md) · [Architecture](../../architecture/20-data-flow.md) · [Tests](../../testing/test-cases/collaboration/30-room-help.md)
