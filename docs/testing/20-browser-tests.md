# Browser Tests

Playwright runs one worker against its own Vite server. Use [Running Browser Tests](../guides/30-running-browser-tests.md) to install Chromium and run the suite.

- Input — The shipped demo, the committed QA project, bundled Ogg files, and two isolated Chromium profiles.
- Steps — Load the demo, import the QA project, edit notes and mixer toggles, release piano keys inside and outside the keyboard, decode samples, force decode failures and exchange collaboration edits.
- Result — Record is disabled, note undo restores the fixture values, mixer audition flags stay local, each piano preview stops once, each bundled sample decodes, and one warning can be dismissed.

The suite replaces health, session, room REST and signaling responses. Both peers use native WebRTC without external ICE servers. Chromium occasionally leaves such a local connection unfinished (2 of 340 measured joins); the app retries after 15 seconds and recovered both times in about 17 seconds, so join checks wait up to 30 seconds. Chromium decodes the actual served assets. The negative codec test replaces the decoder only in its own page.

Editor, track and mixer checks use data attributes and accessible controls so changes to CSS class names leave the locators usable.

[Browser workflow test cases](test-cases/browser/10-sequencer-workflows.md)

`e2e/project-todo.spec.ts` covers the Inspector Todo tab, its file and recovery round trips and a two peer room. [Project Todo test cases](test-cases/app/80-project-todo.md)

`e2e/light-theme.spec.ts` checks text and icon contrast on the light theme screens and that the chosen theme survives a reload. [Color theme test cases](test-cases/app/60-color-theme.md)
