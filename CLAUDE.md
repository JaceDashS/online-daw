# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Online Sequencer (package name `online-daw`): a browser-based MIDI DAW built with React 19, TypeScript and Vite. It also ships as an Electron desktop app. Features include a piano-roll editor, SMF import/export, a Web Audio playback engine with effects, undo/redo, and WebRTC peer-to-peer collaboration over jace-s signaling. Most docs and code comments are in Korean. Start from `docs/00-index.md`.

## Commands

```bash
npm install
npm run dev                 # Vite dev server (http://localhost:5173)
npm run qa                  # dev server + opens /qa (manual QA scenarios; dev-only route)
npm run electron:dev        # compile electron/ then run Vite + Electron
npm run build               # tsc -b && vite build
npm run electron:build:main # compile electron/main.ts + preload only
npm run lint                # eslint .

npm test                    # = test:integration (unit + store + history + sync + midi-all)
npm run test:unit           # several tsx scripts under scripts/unit-tests/
npm run test:store | test:history | test:sync | test:midi-all
npm run test:e2e            # Playwright (Chromium); first run: npm run test:e2e:install
```

CI (`.github/workflows/ci.yml`, Node 24) runs these in order: lint, build, test:integration, electron:build:main, test:e2e.

### Running a single test

- Script tests are plain `tsx` files with a small homegrown `test(name, fn)` runner (node `assert/strict`), not Jest or Vitest. Run one file directly, for example `npx tsx scripts/unit-tests/playback-timeline-tests.ts`. `transport-control-tests.ts` needs `--tsconfig tsconfig.app.json`. The runner in `scripts/unit-tests/index.ts` rejects async tests.
- Adding a new test file under `scripts/unit-tests/` also requires appending it to the `test:unit` script in `package.json`.
- Playwright: `npx playwright test e2e/sequencer.spec.ts -g "<title>"`. The config starts Vite on `127.0.0.1:4174` and fakes the jace-s API origin on port 4175 (`e2e/fixtures/`), so no real server is needed. Traces and reports go to `.tmp/playwright/`. E2E selectors use `data-*` and aria hooks; keep them stable.

## Configuration

The jace-s settings (`VITE_API_URL`, `VITE_SITE_URL`, `VITE_NOTICE_APP_ID`, `VITE_LOGIN_HOSTS`, optional `VITE_TURN_*`) have no built-in defaults. When one is missing, the feature that needs it (collaboration, notices, sign-in) is disabled instead of failing. `VITE_` values are baked into the bundle at build time, so never put secrets in them. Details: `docs/api/10-platform-integration.md`.

## Architecture

### State: module-level store plus pub/sub (no Redux or Zustand)
- `src/store/projectState.ts` holds the single mutable `Project` (`getProject` / `setProject` / `updateProjectImmutable`) and keeps the part/track indexes. It also tracks a document generation counter that is bumped when a whole project is replaced.
- Mutations go through action modules: `projectActions.ts`, `midiPartActions.ts`, `actions/noteActions.ts` and `actions/trackActions.ts`. Each action fires typed events from `projectEvents.ts` (`notifyProjectChange`, `notifyTrackChange`, `notifyMidiPartChange`, `notifyMidiNoteChange`).
- Everything downstream subscribes to those events: React hooks and components, the playback engine (live edits during playback), and collaboration sync. A mutation that skips the notify call will not reach playback or peers.
- Undo/redo (`store/history/`) has two levels. Note-level history lives per MIDI part and is replayed via note patches (`replayNotes.ts`). Part-level history covers parts, tracks, tempo, meter and mixer/effect edits (user edits go through `actions/userEdits.ts`). Pending note history is flushed before a part-level entry is recorded.
- `projectMigration.ts` upgrades legacy project shapes on load. `uiStore.tsx` is React Context for UI-only state.

### Timing model
- Notes and parts are stored in **ticks** (PPQN-based, as in SMF). Seconds are derived through the tempo map (`src/domain/timing/`, `src/utils/midiTickUtils.ts`). Conversions are cached in `timingCache.ts`, so call `clearTimingCache()` after tempo or meter changes.
- Note ticks are relative to their part. `partTimeMapper.ts` converts between part-relative ticks and absolute seconds.

### Playback (`src/core/audio/`)
Audio uses two clocks on purpose. Do not mix them:
- **Audio scheduling**: `PlaybackController` (a singleton, `playbackController`) schedules notes ahead of time against a fixed `AudioContext.currentTime` anchor (`PlaybackAnchor` in `playbackTimeline.ts`). It uses lookahead windows over events from `buildPlaybackEvents.ts`. It never reads UI time.
- **UI time**: a Web Worker clock (`src/workers/playbackClock.worker.ts`) ticks into `playbackTimeStore`, which applies drift correction. The playhead reads that value with requestAnimationFrame, and it is for display only.
- Both clocks start with the same lead time once samples are ready. `AudioEngine` owns the instruments (SFZ-sampled piano/drums, oscillator synth voices), the per-track mixer nodes, and the effect chains (`src/core/effects/`).
- Design docs: `docs/design/playback/15-playback-architecture.md` (index of the related designs), plus `docs/design/audio/`.

### Collaboration (`src/core/sync/`)
- `SignalingClient` talks REST and WebSocket to the jace-s signaling server, and `WebRTCManager` handles the DataChannels. Peers form a host-centered star topology; the host authorizes with a per-room `hostToken` (`hostTokenStore`).
- `SyncManager` subscribes to the store events and broadcasts changes. It applies remote changes through the same store actions, and `ConflictResolver` / `messageIdentity` stop echoes and resolve conflicts. When a peer joins, it receives a full initial-state snapshot and loads it with `setProject` and migration.
- Contract and protocol: `docs/specs/collaboration/`.

### Platform I/O
- `src/transport/` defines `ITransport`, and `getTransport()` picks `WebTransport` or `ElectronTransport` by checking `window.__ELECTRON__`. Route file save/open and similar I/O through it, not through direct browser or Node APIs.
- `electron/main.ts` and `electron/preload.ts` use context isolation and are compiled separately (`tsconfig.electron*.json`, output to `dist-electron/`). The app uses `HashRouter` under `file://` and `BrowserRouter` otherwise.
- Viewports 1120px wide or narrower render `MobileNotSupported` instead of the DAW.

### UI
- Components use CSS Modules. Heavy interaction logic lives in hooks (`src/hooks/useMidiEditor*`, `useNoteDrag`, and similar) and in pure calculation modules next to components (for example `EventDisplay/EventDisplayCalculations.ts`). The unit tests import those pure modules directly, so keep them free of React and DOM dependencies.

## Repository conventions

- Commit format: `[type] Summary` (`feat`, `fix`, `refactor`, `test`, `docs`, `chore`). Main branch is `main`; day-to-day work happens on `dev`.
- Docs follow a numbered layout (`docs/<category>/<area>/<NN>-<topic>.md`, with a `00-index.md` in every folder). Specs, design and test-case docs for the same topic share the same area and number. Domain terms are defined in `docs/10-glossary.md`.
- `case-tests/` holds the fixtures behind QA scenarios (`case-tests/fixtures/qa-project.json` is the standard QA project), not automated tests.
- Git-ignored local paths: `*.private.*`, `tmp/`, `.tmp/`, `scripts/debug/`, `docs/.agent/`.
