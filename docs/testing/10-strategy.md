# Test Strategy

Run `npm run test:integration` for script integration and `npm run test:e2e` for the Chromium suite. The browser suite exercises the app UI with bundled data and simulated external services.

- Input — A change to editor dragging.
- Steps — Run the integration scripts, then run the browser tests against the imported QA project.
- Result — The browser verifies the committed note move and undo using real pointer and keyboard input.

[Script and manual strategy](../testing.md) · [Browser test coverage](20-browser-tests.md)
