# Color Theme

The sequencer has a dark theme, the default, and a light theme. The theme toggle in the toolbar switches between them and the choice is kept after a reload.

- Every surface, control and text follows the selected theme. The light theme has no leftover dark surfaces.
- In the light theme, visible text and icon buttons have at least 4.5 to 1 contrast against their background. Disabled controls, elements dimmed by design and text on clips are exempt.
- The dark theme keeps the colors it had before color tokens were introduced. The only merge is the Feedback dialog error red into the shared danger red.
- Content and signal colors are the same in both themes: clips and clip notes, MIDI note fills, piano keys, sustain ranges, locators, recording red, split preview line and solo red. Modal backdrops, drop shadows and translucent accent tints are also shared. Black key labels stay light because black keys stay dark.
- Each participant of a room has its own mark color in both themes. The name is shown with the color.
- MIDI note borders are lighter than the fill in the dark theme and darker than the fill in the light theme.

- Design: [Color Theme](../../design/app/60-color-theme.md).
- Scenarios: [Color Theme](../../testing/test-cases/app/60-color-theme.md).

## Example

- Input: A first visit with no stored theme.
- Steps: Choose the light mode button and reload the page.
- Expected result: The page opens in the light theme with readable text.
