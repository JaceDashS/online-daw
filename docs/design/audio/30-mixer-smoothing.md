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

## Volume Fader Range

`src/utils/volumeFader.ts` holds the only conversion between stored volume and fader position, and the dB label. The track list, `MixerChannel` and `MasterChannel` use it, and party time animates up to the top position. `AudioEngine` keeps clamping gain to 0 to 1.

- Input — A stored volume, or a fader position from 0 to 120.
- Output — `round(volume * 120)` limited to 0 to 120, `position / 120`, and a label computed from the volume limited to 1.0.
- A wheel step that does not move the fader writes nothing.

- Input — Stored volume 400/120.
- Steps — Show the fader, wheel up at the top, then wheel down.
- Result — Position 120 is shown, wheel up keeps 400/120, wheel down stores 119/120.

[Specification](../../specs/audio/30-mixer-smoothing.md#volume-fader-range) · [Architecture](../../architecture/00-index.md) · [Test cases](../../testing/test-cases/audio/30-mixer-smoothing.md#volume-fader-range)
