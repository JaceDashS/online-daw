# Color Theme Design

- Input: The stored `theme` value (`light` or `dark`, default `dark`) and the theme toggle.
- Output: The `data-theme` attribute on the root element, which selects one set of color tokens.
- Code: `src/styles/theme.css`, `src/utils/theme.ts`, `src/main.tsx`, `src/components/Toolbar/ThemeToggle.tsx`.
- Spec: [Color Theme](../../specs/app/60-color-theme.md).
- Architecture: [Overview](../../architecture/10-overview.md).
- Scenarios: [Color Theme](../../testing/test-cases/app/60-color-theme.md).

## Token Rules

`src/main.tsx` imports the token file before other styles. Component CSS modules and inline styles use `var(--token)`. A new theme dependent color needs a token with a dark and a light value.

`scripts/unit-tests/color-token-tests.ts` rejects raw colors in component CSS modules except the shared colors listed in the spec. The development only QA page is not checked.

## Token Groups

- Backgrounds, text and borders.
- Controls, handles, sliders and knobs.
- Accents and states, including toasts and collaboration connection quality.
- Timeline ruler, playhead, export range and scrollbar.
- MIDI note border lightness. `MidiEditorCalculations.ts` and `NoteLayer.tsx` use it inside `hsl()` inline values.
- Level meter.
- Loading card, shadows and content shown over a dark backdrop.

## Example

- Input: The user chooses the light mode button.
- Steps: `applyTheme` sets `data-theme` to `light` and stores it. The browser resolves every token to its light value.
- Result: The toolbar, lists, editor and dialogs change without a reload.
