# Recovery Save Cost

Cost of writing one [recovery copy](../design/app/70-project-recovery.md) during playback, measured on 2026-12-24.

## Setup

- Production build served by `vite preview`, headless Chromium 141, a 6 core desktop CPU, Windows 11. Other work could run on the machine.
- Projects with 8 piano tracks and 1k, 10k or 100k notes (parts of 125, 250 or 500 notes), playback running.
- Each save follows a track rename. The first save, which opens the database, is left out. Values are medians of 7 saves.
- Main thread time is the timer task that builds the snapshot plus every `put` (where the structured clone happens). Largest block is the longest of those tasks. Frame gap is the longest interval between animation frames during the save, with the same length of playback just before it as the baseline. Late notes are audio `start` calls whose time had already passed.
- Single put is the same project stored with one unchunked `put`, median of 5.

## Results

| Notes | CPU | Main thread ms | Largest block ms | Save wall ms | Frame gap ms | Baseline gap ms | Late notes | Single put ms |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 1k | normal | 0.6 | 0.3 | 0.8 | 17.2 | 17.1 | 0 | 0.2 |
| 10k | normal | 1.9 | 0.4 | 2.6 | 17.0 | 17.1 | 0 | 2.1 |
| 100k | normal | 14.6 | 0.6 | 25.4 | 17.3 | 17.3 | 0 | 17.4 |
| 1k | 4x slower | 2.2 | 1.2 | 2.6 | 18.0 | 18.7 | 0 | 0.6 |
| 10k | 4x slower | 8.2 | 2.1 | 34.0 | 19.2 | 18.8 | 0 | 8.5 |
| 100k | 4x slower | 69.6 | 2.2 | 437.6 | 23.3 | 21.6 | 0 | 81.6 |

A second run at normal speed gave main thread medians of 0.5, 2.1 and 13.8 ms and largest medians of 0.3, 0.5 and 0.5 ms. The worst single block over all saves was 1.0 ms at normal speed and 5.6 ms slowed down. No long task above 50 ms overlapped a save.

The `pagehide` write sends all requests in one task, so its cost is about the main thread column, not the largest block.
