# Rooms That Explain Themselves

[Specification](../../../specs/collaboration/30-room-help.md) · [Design](../../../design/collaboration/30-room-help.md)

## Help After Opening a Room

- Input: A new room.
- Steps: Host, read the panel, press Allow.
- Result: The panel is open with the next step, then shows the remaining seconds.
- Test: [room-help.spec.ts](../../../../e2e/room-help.spec.ts) — helps two people into a room and shows who works where

## Refused Join

- Input: A join without permission, to a full room, to an expired room and with an unknown code.
- Steps: Press Join.
- Result: Each message names the reason and the next step.
- Test: [room-help-tests.ts](../../../../scripts/sync-tests/room-help-tests.ts) — join refusals name the reason and the next step · [room-help.spec.ts](../../../../e2e/room-help.spec.ts) — explains why a join was refused

## Invitation Link

- Input: A link with `?room=1234`, on the web and in the desktop app, and a malformed code.
- Steps: Open the link.
- Result: The Join form holds the code, nothing is sent and the address no longer has the code. A malformed code is only removed. The desktop link uses the public address.
- Test: [room-help-tests.ts](../../../../scripts/sync-tests/room-help-tests.ts) — invitation links use the page address on the web and the public address on the desktop · the room code is read once and removed from the address · [room-help.spec.ts](../../../../e2e/room-help.spec.ts) — helps two people into a room and shows who works where

## Refused Clipboard

- Input: A browser that rejects writing to the clipboard.
- Steps: Press Copy code.
- Result: A message appears and the panel shows the code selected for manual copying.
- Test: [room-help.spec.ts](../../../../e2e/room-help.spec.ts) — shows the text to copy when the clipboard refuses

## Names

- Input: An empty name, a long name with spaces and markup, and a change while in the room.
- Steps: Set the name on either side.
- Result: Everyone shows the same trimmed name of at most 24 characters as text. An empty name shows `Host` or `Guest 1`.
- Test: [room-help-tests.ts](../../../../scripts/sync-tests/room-help-tests.ts) — display names are trimmed · the host numbers guests · [room-help.spec.ts](../../../../e2e/room-help.spec.ts) — helps two people into a room and shows who works where

## Work Places

- Input: Two peers that select tracks and open a part.
- Steps: Select, edit, close and leave.
- Result: The other side shows the mark on the track and the part, and removes it on close and leave.
- Test: [room-help.spec.ts](../../../../e2e/room-help.spec.ts) — helps two people into a room and shows who works where

## Place After a Retry

- Input: A connected guest with a mark whose peer connection fails once.
- Steps: Wait for the retry.
- Result: The guest returns as the same numbered guest and each mark appears once.
- Test: [room-help-tests.ts](../../../../scripts/sync-tests/room-help-tests.ts) — a peer retry drops the old place and keeps the number · [room-help.spec.ts](../../../../e2e/room-help.spec.ts) — keeps one mark per person through a peer retry

## Send Rate

- Input: Twenty selection changes in a row.
- Steps: Wait for the interval.
- Result: At most one message per 300 ms is sent and nothing when nothing changed.
- Test: [room-help-tests.ts](../../../../scripts/sync-tests/room-help-tests.ts) — presence is sent at most once per interval and only on change

## Older Client

- Input: An older build as the guest or the host.
- Steps: Join, edit and select tracks.
- Result: The song keeps syncing. The newer side shows a numbered guest or only host and self.

## Closing the Panel

- Input: An open room panel.
- Steps: Press Escape, open it again and click outside.
- Result: The panel closes both times.
- Test: [room-help.spec.ts](../../../../e2e/room-help.spec.ts) — helps two people into a room and shows who works where
