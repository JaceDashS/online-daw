# Color Theme Scenarios

- Spec: [Color Theme](../../../specs/app/60-color-theme.md).
- Design: [Color Theme](../../../design/app/60-color-theme.md).

## Light Main Screen
- Input: The QA project in the light theme with the track list, mixer, inspector and two effect cards visible.
- Steps: Compare every visible text and icon button color with its background.
- Result: Each pair has at least 4.5 to 1 contrast.
- Test: `e2e/light-theme.spec.ts` → "keeps the main screen readable in the light theme".

## Light MIDI Editor
- Input: A part open in the MIDI editor in the light theme.
- Steps: Check the editor text including white and black key labels.
- Result: Each pair has at least 4.5 to 1 contrast.
- Test: `e2e/light-theme.spec.ts` → "keeps the MIDI editor readable in the light theme".

## Focused BPM Input
- Input: The light theme.
- Steps: Click the BPM input.
- Result: The focused value is black and readable.
- Test: `e2e/light-theme.spec.ts` → "keeps the focused BPM input readable in the light theme".

## Theme Persistence
- Input: A first visit with no stored theme.
- Steps: Switch to light, reload, then switch to dark.
- Result: Each choice applies and the light choice survives the reload.
- Test: `e2e/light-theme.spec.ts` → "switches the theme and keeps it after a reload".

## Light Menus And Dialog
- Input: The light theme.
- Steps: Open the File menu, the Collaboration menu and the Feedback dialog.
- Result: Their text and icons meet the contrast rule.
- Test: `e2e/light-theme.spec.ts` → "keeps the File menu readable in the light theme".
- Test: `e2e/light-theme.spec.ts` → "keeps the Collaboration menu readable in the light theme".
- Test: `e2e/light-theme.spec.ts` → "keeps the Feedback dialog readable in the light theme".

## Raw Component Color
- Input: A component CSS module that sets a text color to a hex value outside the shared color list.
- Steps: Run the unit tests.
- Result: The color token check fails and names the file, selector and color.
- Test: `scripts/unit-tests/index.ts` → "component CSS modules use color tokens instead of raw colors".
