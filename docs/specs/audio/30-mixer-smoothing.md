# Mixer Smoothing

Live track and master volume and pan changes settle smoothly. Scheduled notes use the latest controls for their track. A duplicated target leaves the active transition alone.

- Input — An old note is queued while its track volume changes.
- Steps — Move the fader and let the old note dispatch.
- Result — The note uses the current track gain as it approaches the new target.

[Design](../../design/audio/30-mixer-smoothing.md)
