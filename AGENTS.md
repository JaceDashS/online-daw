# Online Sequencer

Online DAW is a React and TypeScript MIDI editor built with Vite. It runs in the browser and in Electron. Start with the [documentation index](docs/00-index.md) and [glossary](docs/10-glossary.md). Check the [feature specifications](docs/specs/00-index.md), [designs](docs/design/00-index.md) and [test cases](docs/testing/test-cases/00-index.md) for the area you are changing.

## Working on the editor

- Look in `src/store/` for project edits and undo history. Reuse existing actions from components and hooks. Check undo, redo and synchronization when changing an edit.
- Use `src/domain/timing/` for tick and time conversions. Keep MIDI import and export in `src/core/midi/`. See the [MIDI specification](docs/specs/app/20-midi-standard-compliance.md).
- Check the [playback design](docs/design/playback/00-index.md) before changing scheduling in `src/core/audio/` or the clock in `src/workers/`. Keep sample assets in `public/samples/` untouched unless the task requires them.
- For collaboration, check `src/core/sync/` and the [server contract](docs/specs/collaboration/13-server-api.md). For platform I/O, use `getTransport()` in `src/transport/index.ts`. Electron main and preload code lives in `electron/`.
- Follow the surrounding strict TypeScript and CSS Modules conventions. Extend existing tests and keep related specifications, designs and test cases linked.

## Local commands

Use Node.js 24 to match [CI](.github/workflows/ci.yml). Install dependencies with `npm ci`. For desktop development keep the Electron binary download enabled.

| Task | Command |
| --- | --- |
| Start Vite or open the development QA page | `npm run dev` or `npm run qa` |
| Start Electron on Windows | `npm run electron:dev` |
| Lint and build the web app | `npm run lint` and `npm run build` |
| Compile Electron main and preload | `npm run electron:build:main` |
| Run unit, store, history, sync and MIDI scripts | `npm test` |
| Install Chromium and run Playwright | `npm run test:e2e:install` then `npm run test:e2e` |

Follow the [test strategy](docs/testing/10-strategy.md) and [browser setup guide](docs/guides/30-running-browser-tests.md). Playwright starts its own Vite server and simulates external services. Report any outstanding live collaboration, listening or device checks separately.

## Timing regression example

- **Input** — A 6/8 project at 120 BPM and 480 PPQN with a note at tick 1440.
- **Steps** — Run `npm run test:midi-tick` and check the [meter independence cases](docs/testing/test-cases/timing/10-meter-independent-timing.md).
- **Result** — The note starts at bar two, 1.5 seconds into playback. A quarter note still lasts 0.5 seconds.
