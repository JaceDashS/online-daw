# Demo Project Loading Scenarios

- Code: `src/pages/DawPage.tsx` (startup demo MIDI effect), `src/core/demo/demoProject.ts`.

## Slow Demo Response After User Edits

- Input: A fresh web session with an empty project and a slow demo MIDI request.
- Steps: Before the response arrives, add a track, open a saved project or import a MIDI file. Any project, track, part or note change event marks the project as touched.
- Result: When the demo response arrives it is discarded. The user's project, BPM and master effects are unchanged.

## Development Strict Mode Double Mount

- Input: `npm run dev` with React Strict Mode, which mounts the page effect twice.
- Steps: The first effect run is cancelled by its cleanup before its response is applied.
- Result: The demo is applied at most once, with one delay and one reverb master effect.

## BPM Edit Right After The Demo Appears

- Input: The demo MIDI file has a first tempo of 500,000 MPQN (120 BPM).
- Steps: The rounded BPM is written into the imported project's tempo map before `setProject`, so the project is published once with its final tempo. The user changes BPM to 90 immediately afterwards.
- Result: The project stays at 90 BPM. No deferred BPM update runs after publication, so a user edit is never overwritten.
