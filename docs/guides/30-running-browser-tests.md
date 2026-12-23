# Running Browser Tests

Install project dependencies with `npm ci` and install the lockfile-matched Chromium with `npm run test:e2e:install`. On Ubuntu CI use `npx playwright install --with-deps chromium` to install system dependencies too.

Run `npm run test:e2e` from the repository root. Playwright starts Vite on `127.0.0.1:4174` and intercepts the test API origin on port 4175. Set `E2E_PORT` to move both ports (the API uses the next port), for example to run two checkouts at once. The local runner makes one attempt per test. The CI runner permits one retry. Failure traces and the HTML report are under `.tmp/playwright/`.

- Input — A working tree with dependencies and Chromium installed.
- Steps — Run `npm run test:e2e -- --repeat-each=3 --workers=1`. Inspect a failing run with `npx playwright show-report .tmp/playwright/report`.
- Result — Each workflow runs three times in fresh browser contexts.

[Browser test coverage](../testing/20-browser-tests.md)
