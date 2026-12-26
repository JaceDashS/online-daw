# Instrument Scenarios

- Spec: [Instruments](../../../specs/audio/50-instruments.md)
- Design: [Instruments](../../../design/audio/50-instruments.md)

`e2e/instrument-sound.spec.ts`는 실제 `AudioEngine`을 `OfflineAudioContext`에 연결해 확인한다. 측정값은 [Instrument Voice Cost](../../../benchmarks/60-instrument-voice-cost.md)에 있다.

## Pitch Over The Key Range

- Input: 새 악기마다 음 21, 36, 60, 84, 108과, 음 60에 +200 cent 벤드
- Steps: 렌더링해 기본 주파수를 잰다.
- Result: 기대 음에서 20 cent 안이다. Choir의 음 21은 기본음 부분음의 위치로 잰다.
- Test: `e2e/instrument-sound.spec.ts` → "every synth instrument plays in tune over the key range and follows pitch bend"

## Level And Chord Headroom

- Input: velocity 100의 1초 음과 velocity 127의 6음 화음, 기본 트랙 볼륨
- Steps: 최대 진폭과 integrated loudness를 Lead, Pad와 비교한다.
- Result: 최대 진폭은 둘 모두와 3 dB 안, loudness는 둘 중 하나와 3 dB 안이다(Lead와 Pad가 약 7 dB 다르다). 화음은 1.0을 넘지 않는다.
- Test: `e2e/instrument-sound.spec.ts` → "new instruments are as loud as Lead or Pad and a six note chord does not clip"

## No Sample Jumps

- Input: 새 악기마다 예약한 음, 2 ms 음, 음 중간에서 시작한 음, 건반 떼기, 정지, 반복 끝
- Steps: 끊는 구간의 최대 표본 차이를 끊지 않은 같은 음과 비교한다.
- Result: 비율이 1.3 미만이고 릴리스 뒤에는 소리가 없다. 시작은 0에서 올라간다.
- Test: `e2e/instrument-sound.spec.ts` → "notes start, release and are cut without sample jumps" (악기를 셋으로 나눔)

## Releasing Older Instruments

- Input: Bass, Pad, Lead, Piano, Drum의 건반과 미리듣기. 어택 중, 감쇠 중, 지속 중에 뗀다.
- Steps: 떼지 않은 소리와 비교한다. 릴리스 중에 한 번 더 떼거나 정지한다.
- Result: 뗀 뒤 0.5 ms 안에 줄어든 진폭이 10% 미만이고, 최대 표본 차이의 비율이 1.3 미만이다. 두 번째 동작으로 음량이 커지지 않는다.
- Test: `e2e/instrument-sound.spec.ts` → "releasing a key or a preview of the older instruments does not step the level"; `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "every live and preview release ramps a separate gain from 1 exactly once"

## Held Key Decay And Distinct Spectra

- Input: 3초 동안 누른 건반, 그리고 음 60의 1초 음
- Steps: 처음과 3초 무렵의 크기를 비교하고, 합성 악기끼리 1/3 옥타브 대역을 비교한다.
- Result: 감쇠 악기는 8 dB 넘게 작아지고 나머지는 4 dB 안이다. 모든 쌍의 대역 차이 평균은 3 dB를 넘는다.
- Test: `e2e/instrument-sound.spec.ts` → "struck and plucked instruments decay while a key is held, the others keep sounding", "the synth instruments have different spectra"

## Bend And Release Stages

- Input: 합성 악기마다 벤드가 있는 음, Electric Piano의 건반 떼기
- Steps: 예약한 detune과 게인 값을 확인한다.
- Result: 발진기와 FM 변조기는 벤드를 따르고 비브라토 LFO는 그대로다. 릴리스는 별도 게인에서 값 1부터 시작한다.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "every synth instrument bends each pitched oscillator and leaves its vibrato LFO alone", "releasing a held key of a new instrument ramps from a known gain on a separate stage"

## Unknown And Audio IDs

- Input: `future-instrument`와 `audio`인 트랙
- Steps: 저장하고 다시 열어 재생, 건반 연주, 미리듣기, MIDI 내보내기를 한다.
- Result: 모르는 ID는 그대로 저장되고 피아노로 들리며 program 없이 나간다. `audio`는 어떤 경로에서도 소리가 나지 않는다.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "an unknown instrument ID plays as piano, and the audio track ID stays silent"; `scripts/unit-tests/midi-roundtrip-tests.ts` → "an unknown instrument ID is saved as it is and exports without a program"

## GM Program Mapping

- Input: program 하나를 쓰는 SMF와, 악기를 고른 트랙
- Steps: 가져오고, 내보낸 뒤 다시 가져온다.
- Result: [Instrument List](../../../specs/audio/50-instruments.md#instrument-list)의 악기가 되고, 고른 악기의 program이 나가며 다시 같은 악기가 된다. 가져온 원래 program은 유지한다.
- Test: `scripts/unit-tests/midi-roundtrip-tests.ts` → "GM programs import as the closest instrument and unmatched ones as piano", "export writes the chosen instrument program and keeps an imported one", "the instrument table has one entry per ID and each GM program belongs to one instrument"

## Track Selection and Mixing

- Input: Three tracks with MIDI notes and different velocities.
- Steps: Select Bass, Pad and Lead, one per track. Preview each from its editor, then play all three tracks. Solo one track and adjust its volume, pan and effects.
- Result: The editor previews the selected timbre. Playback uses the track's mixer path and responds to solo, volume, pan and effects. Synth notes generate no sample downloads.

## Retrigger and Stop

- Input: A bass preview on MIDI 69 followed immediately by a pad preview on the same pitch.
- Steps: Start the second preview, let the first end, then release the key. Stop the engine during the pad's release.
- Result: Both bass oscillators fade on retrigger. Both pad oscillators respond to key-up, and stop fades the release for up to 5 ms.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "synth previews release all oscillators and stale endings cannot stop the next voice".

## Partial Note Scheduling

- Input: A lead note from 1.0 to 1.5 seconds passed to the audio engine with playback time 1.25 seconds.
- Steps: Schedule the note, then let the oscillator reach note-off.
- Result: The oscillator plays the remaining 250 ms, then releases for 120 ms. An already-ended note produces no oscillator.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "synth playback skips sample prefetch and plays only the remaining duration plus release".

## GM Percussion Keys

- Input: A drum track with notes 35, 36, 37, 39, 41, 43, 45, 54, 56 and 58.
- Steps: Preview and play each note.
- Result: 35 and 36 use the same acoustic kick. Keys 41 and 43 share LowTom, and 45 uses MidTom. Keys 37, 39, 54, 56 and 58 trigger side stick, hand clap, tambourine, cowbell and vibraslap, respectively.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` checks the mapping and the presence of its files. Listening is a manual check.

## Descending tom fill

- Input: Drum notes 50, 48, 47, 45, 43 and 41.
- Steps: Preview each key and schedule the fill.
- Result: High, Mid and Low tom recordings each play at root pitch then two semitones below root, in both paths.

## Project Compatibility

- Input: A shared project with a pad track and a track with an unrecognized instrument ID.
- Steps: Sync the project, preview a middle C on both tracks and start playback.
- Result: The pad ID survives sync. The unrecognized ID previews and plays as piano.
- Test: `scripts/sync-tests/index.ts` (initial state), `scripts/unit-tests/index.ts` (event building), `scripts/unit-tests/audio-engine-lifecycle-tests.ts` (preview fallback).
## General MIDI import

- Input: A format-1 timing conductor, a channel-10 percussion track, and melodic tracks using programs 33, 83 and 94.
- Steps: Import the file and inspect playable lanes.
- Result: Timing survives without a conductor lane. The instruments are drum, bass, lead and pad. Mixed drums/melody stay in one lane using piano; MIDI channels remain intact.

## General MIDI export

- Input: Five instrument lanes whose notes all request the same MIDI channel.
- Steps: Export MIDI and inspect channel state at the first simultaneous note.
- Result: Native melodic programs are initialized independently before their notes; drums and their controllers use channel 10 (zero-based 9). Re-import reproduces all five native sounds.
## Post-FX track mute and solo

- Input: Two pads holding long notes; another hit on each track already in lookahead.
- Steps: Mute one track, briefly solo the other, then restore both before the envelopes end.
- Result: Track meters and master receive the gated, post-effect signal. Ringing voices keep their timeline positions and may return on unmute; pending hits are reconciled without restarting transport or the click track.
## Master stereo pan

- Input: A master pan set before playback, followed by a change while a track is ringing.
- Steps: Start playback, pan across the stereo field and recreate the audio context.
- Result: The post-fader panner feeds both speakers and master meters; its value is clamped and survives recreation.

See [Mixer Smoothing Test Cases](30-mixer-smoothing.md) for target changes and queued notes.
