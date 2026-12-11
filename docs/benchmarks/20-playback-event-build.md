# Playback event build

Node/tsx on the development machine, 3 warmups then mean of 10 complete event builds. Notes start 60 ticks apart, last 90 ticks (clipped to their part), PPQN 480. The 10k fixture has 8 tracks × 10 parts × 125 notes; the 50k fixture has 10 × 25 × 200. Pedal switches every 480 ticks, about one event per 16 notes. Tempo changes are 7680 ticks apart.

| Fixture | Previous (ms) | Compiled (ms) |
|---|---:|---:|
| 2k notes, one tempo | 1.21 | 0.42 |
| 10k with pedal, one tempo | 5.24 | 1.22 |
| 10k with pedal, 50 changes | 33.16 | 2.03 |
| 50k with pedal, 50 changes | 252.71 | 10.98 |

These are CPU times for the builder, not browser callback latency or a CI threshold. Timing projections are compiled once per build; equal-tick CC64 events are evaluated in source order before deciding the note's end.
