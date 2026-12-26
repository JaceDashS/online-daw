# Rooms That Explain Themselves

Two people who have never used a room can get into one without help, and see who is there and where they work.

## Help While Joining

- After the host opens a room, the room panel opens and says what to do: send the code and press Allow, which lets people join for 1 minute. While joining is allowed, the panel shows the remaining seconds. The panel keeps showing the room lifetime.
- A refused join says the likely reason and the next step.

| Cause | What the guest reads |
|---|---|
| The host has not pressed Allow or the minute is over | Ask the host to press Allow |
| `ROOM_NOT_FOUND` or `INVALID_ROOM_CODE` | Check the four digits |
| The room is full | Ask the host to free a place |
| The room has expired | Ask the host to start a new room |
| `KICKED` | The host removed you |
| `RATE_LIMITED` | Wait and press Join again |

Other errors keep their own message.

## Copying the Code and Link

- The room panel copies the code, or an invitation link with `?room=` and the code. The button confirms the copy. If the clipboard refuses, the panel shows the text for manual copying.
- On the web the link uses the address of the page. The desktop app uses the public address that `index.html` declares as canonical.
- Opening the link fills the Join form. It does not join. Joining asks the same confirmation as before. The code is removed from the address after it is read.

## Names

- Everyone can set a display name in the Collaboration menu or the room panel. It is stored on this computer, empty by default, trimmed and limited to 24 characters. No account name or e-mail is used.
- Without a name the host is `Host` and guests are `Guest 1` to `Guest 3`. All peers show the same names, and a new name shows at once.
- Names travel only between peers and are shown as plain text.

## Where Others Work

- Each other participant's selected track has a mark on its track header. A part that they are editing has a mark on the part. A mark has the participant's color and name; two or more marks in one place use short names, with the full name as the tooltip.
- Marks are removed when the participant leaves, is removed or retries the connection, and when the room ends. They are not part of the song, the undo history or the recovery copy. Mouse pointers are not shared.

## Closing the Panel

Escape or a click outside closes the room panel.

## Older Clients

A client without this feature can stay in the room. It ignores the new messages. A newer host shows it as a numbered guest, and a newer guest in an older host's room sees only the host and itself.

## Example

- Input: A guest opens an invitation link while the host has not pressed Allow.
- Steps: The guest presses Join, reads the message, asks the host to press Allow and presses Join again.
- Result: The first attempt says to ask the host to press Allow. The second one joins, and both panels list `Host` and `Guest 1`.

[Design](../../design/collaboration/30-room-help.md) · [Tests](../../testing/test-cases/collaboration/30-room-help.md)
