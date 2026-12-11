# Sample Decoding

- Input — A bundled sample URL and the current audio context.
- Output — A cached audio buffer or a null result.
- Code — `src/core/audio/AudioEngine.ts` and `src/utils/toastStore.ts`.

```mermaid
flowchart LR
    A[Fetch sample] --> B[Decode with owning context]
    B -->|Valid buffer and current context| C[Cache buffer]
    B -->|First current decode failure| D[Show warning]
```

The pending promise owns its map entry. It can publish a result only while both the entry and context still belong to it. A module-level flag shares warning state across playback and preview.

- Input — An old context still decoding when a new context loads the same URL.
- Steps — Dispose the old context, start the new load and settle the old promise first.
- Result — The new request still owns the entry and can cache its result.

[Specification](../../specs/audio/10-sample-decoding.md) · [Architecture](../../architecture/00-index.md) · [Test cases](../../testing/test-cases/audio/10-sample-decoding.md)
