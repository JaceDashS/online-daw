# Transport Interruption

- Input — A group of scheduled sources with its onset and earliest end on the audio clock.
- Output — Immediate cancellation or a bounded fade that modifies the group's stop time.
- Code — `AudioEngine.ts`, `Metronome.ts` and `voiceInterruption.ts` in `src/core/audio/`.

```mermaid
flowchart LR
    A[Voice envelope] --> B[Interruption gain]
    B --> C[Track or preview output]
```

The unity gain applies a linear ramp to the whole voice, including both oscillators of a pad. Cleanup disconnects the gain when the last source ends. Transport disposal disconnects immediately. The preview release keeps its own envelope and can shorten the maximum interruption deadline.

Each source receives its own stop call. A stop error from one source leaves the remaining calls in place.

- Input — A preview already releasing with 2 ms left.
- Steps — Stop the engine twice.
- Result — The interruption gain fades over the remaining 2 ms and the second stop leaves the deadline in place.

[Specification](../../specs/audio/20-transport-interruption.md) · [Architecture](../../architecture/00-index.md) · [Test cases](../../testing/test-cases/audio/20-transport-interruption.md)
