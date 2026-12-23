# Mixer Smoothing

- Input — A finite track or master gain or pan target.
- Output — AudioParam automation with a 10 ms time constant for a changed target.
- Code — `src/core/audio/AudioEngine.ts` and `src/core/audio/PlaybackController.ts`.

```mermaid
flowchart LR
    A[Project and live mixer settings] --> B[Track or master requested target]
    B --> C[AudioParam target automation]
    D[Scheduled note] --> E[Existing track graph]
```

Track creation sets gain and pan directly. Subsequent moves compare against the stored targets, and note dispatch uses the existing graph without rewriting either control. Startup, project snapshots and live mixer events supply mix settings. Master targets survive audio context replacement.

- Input — A fader initially at 0.8, then moved to 0.5 and back to 0.8 before it settles.
- Steps — Send both changes at the same audio-clock time.
- Result — Both requests reach the AudioParam because the stored target changed twice.

[Specification](../../specs/audio/30-mixer-smoothing.md) · [Architecture](../../architecture/00-index.md) · [Test cases](../../testing/test-cases/audio/30-mixer-smoothing.md)

## Wheel input

The mixer controls and the toolbar time signature selects attach a non-passive native wheel listener through `src/hooks/useNonPassiveWheel.ts`, because React registers `onWheel` passively and `preventDefault` has no effect there. The listener is added once per element, removed on unmount and always calls the latest handler.
