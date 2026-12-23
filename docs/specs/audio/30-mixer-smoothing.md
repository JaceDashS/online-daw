# Mixer Smoothing

Live track and master volume and pan changes settle smoothly. Scheduled notes use the latest controls for their track. A duplicated target leaves the active transition alone.

- Input — An old note is queued while its track volume changes.
- Steps — Move the fader and let the old note dispatch.
- Result — The note uses the current track gain as it approaches the new target.

[Design](../../design/audio/30-mixer-smoothing.md)

## Volume Fader Range

The track list, mixer channel and master faders have positions 0 to 120. The stored volume is position divided by 120, so the top of the fader is the loudest level the engine plays (volume 1.0, +1.6 dB).

- Position 100 is 0 dB. Double click returns to it.
- The label reads -∞ dB at 0, 0.0 dB within 0.05 dB, and otherwise one decimal with a plus sign above 0.
- A stored volume above 1.0, from an older project or a peer, shows position 120 and +1.6 dB. Loading and showing it leave the stored value unchanged. Only a fader move changes it.

- Input — A track with a stored volume of 400/120.
- Steps — Open the project and turn the wheel down one step on its fader.
- Result — The fader first shows +1.6 dB, then position 119 and +1.5 dB.

[Design](../../design/audio/30-mixer-smoothing.md#volume-fader-range) · [Test cases](../../testing/test-cases/audio/30-mixer-smoothing.md#volume-fader-range)
