# Sample Decoding

The first bundled sample decode failure shows a dismissible warning that stays visible until closed. Playback and editor previews share the warning limit for the lifetime of the page. Loads can retry and synth instruments remain available.

- Input — The editor and transport each try to decode an unreadable sample.
- Steps — Start playback and preview a key, then dismiss the warning.
- Result — Only one warning appears. Later failures are logged.

[Sample decoding design](../../design/audio/10-sample-decoding.md)
