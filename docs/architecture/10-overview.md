# Architecture Overview

## Feedback Composer

The app opens feedback locally and retains the existing comments API and authentication boundary. See [Feedback Dialog Design](../design/app/98-feedback-dialogs.md) for the UI and transport paths.

## Project Recovery

`src/core/recovery/` listens to the project store events and keeps a local copy of unsaved work in IndexedDB. Playback and collaboration do not depend on it. See [Project Recovery Design](../design/app/70-project-recovery.md).

## Project Storage

`src/core/sounds/` holds the sound files of the current document outside the project object; the project lists only their metadata. `src/core/songStorage/` writes that document to a project folder or a zip file, with one folder interface for the browser and the Electron main process. See [Project Save and Load Design](../design/app/30-project-save-load-specification.md#song-folder-storage).

## Lazy Loaded Parts

첫 화면에 필요 없는 코드는 따로 받는다. MIDI 에디터는 처음 열 때, 협업 버튼과 협업 코드는 툴바를 그린 직후에, 개발자 패널과 어드민 미리보기 패널은 볼 수 있는 사용자에게만 불러온다.

- Input: 일반 사용자의 첫 접속
- Steps: 메인 청크와 react-vendor를 받고 협업 청크를 이어서 받는다.
- Result: 관리자 패널 청크는 요청하지 않는다.

[Data flow](20-data-flow.md)

## MIDI Input And Recording

`src/core/midi-input/` reads Web MIDI and plays held keys through the audio engine. `src/core/recording/` turns the same messages into notes and writes them to the store when the recording ends, so playback, history and collaboration see one ordinary part change. See [MIDI Keyboard and Recording Design](../design/audio/70-midi-keyboard-recording.md).

## Audio Clips

`src/domain/audio/` holds the pure clip, WAV and peak calculations. `src/core/sounds/` imports files and reads waveforms, and `src/core/audio/audioClipPlayer.ts` schedules short slices read from the stored WAV into the same track chain as the instruments. The playback controller only hands it the audio anchor, the loop and the lookahead. See [Audio Tracks Design](../design/audio/90-audio-tracks.md).
