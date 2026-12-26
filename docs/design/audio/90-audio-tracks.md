# Audio Tracks

- Input: 프로젝트의 오디오 트랙과 `audioClips`, 소리 저장소의 WAV 파일, 가져온 파일, 재생 기준점과 반복 구간
- Output: 샘플 프레임에 맞춘 재생 예약, 파형을 가진 조각 화면, 저장할 WAV
- Code: [audioClips.ts](../../../src/domain/audio/audioClips.ts), [wav.ts](../../../src/domain/audio/wav.ts), [peaks.ts](../../../src/domain/audio/peaks.ts), [audioClipPlayer.ts](../../../src/core/audio/audioClipPlayer.ts), [clipRender.ts](../../../src/core/audio/clipRender.ts), [soundBlocks.ts](../../../src/core/audio/soundBlocks.ts), [AudioEngine.ts](../../../src/core/audio/AudioEngine.ts)의 `clipOutput`, [PlaybackController.ts](../../../src/core/audio/PlaybackController.ts), [importAudio.ts](../../../src/core/sounds/importAudio.ts), [placeSounds.ts](../../../src/core/sounds/placeSounds.ts), [audioImportRun.ts](../../../src/core/sounds/audioImportRun.ts), [peakCache.ts](../../../src/core/sounds/peakCache.ts), [audioClipActions.ts](../../../src/store/actions/audioClipActions.ts), [AudioLaneClips.tsx](../../../src/components/EventDisplay/AudioLaneClips.tsx), [audioClipEdit.ts](../../../src/components/EventDisplay/audioClipEdit.ts), [audioClipDrag.ts](../../../src/components/EventDisplay/audioClipDrag.ts), [blockStrayFileDrops.ts](../../../src/utils/blockStrayFileDrops.ts)

## Data

조각의 위치는 `startTick`(음악 위치), 내용은 `offsetSeconds`와 `durationSeconds`(실제 시간)이다. 초 값은 `clipStartSeconds`가 템포맵으로 구한다. 오디오 트랙의 `instrument`는 `audio`이며 [`resolveInstrument`](50-instruments.md#instrument-table)가 걸러 노트를 내지 않는다. 박자 변경은 `startTick`을 마디 위치에 맞춰 다시 구한다.

`repairAudioClips`는 읽을 때 형식이 어긋난 항목, 오디오 트랙에 없는 항목, 겹치는 ID를 버린다. 소리 목록에 없는 ID는 남긴다. `setSoundUsage`는 프로젝트의 조각, 조각 클립보드, 실행 취소와 다시 실행 스택에서 `soundId`를 모은다.

## Scheduling

```mermaid
flowchart LR
    F[WAV file] --> B[Sound blocks]
    B --> R[Render slice]
    R --> S[AudioBufferSource per slice]
    S --> T[Track chain]
    A[Playback anchor] --> P[Clip player]
    P --> R
```

블록 파일에서 읽은 뒤 조각 단위로 만들어 트랙 체인에 예약한다. 컨트롤러는 노트 스케줄러를 돌 때 기준점, 반복 구간, lookahead를 `AudioClipPlayer.update`에 넘긴다. UI 시간은 읽지 않는다.

- 플레이어는 지금부터 `lookahead + 1초`까지에 걸친 조각 구간을 구한다. 구간의 시작과 끝은 컨텍스트 샘플 프레임의 정수이며, 회차 경계는 한 식으로 구해 앞 회차의 끝과 다음 회차의 시작이 같다.
- 구간을 0.5초 조각으로 잘라 `renderSlice`가 출력 샘플레이트로 만든다. 원본 위치는 조각 시작에서 센 프레임 번호로 구하므로 반올림이 쌓이지 않는다. 샘플레이트가 같으면 원본 샘플 그대로이고, 다르면 windowed sinc로 보간한다.
- 구간을 구하기 전에 `joinContinuousClips`가 이어지는 조각을 하나로 본다. 위치를 한 번만 반올림하고 원본 위치를 같은 곳에서 세므로 나누기 전과 샘플까지 같고, 재생 중에 나눠도 다시 예약하지 않는다. 곡의 조각은 바꾸지 않는다.
- 음량, 페이드, 자른 자리의 3ms 페이드는 조각을 만들 때 샘플에 곱한다.
- 재생 중 조각이 바뀌면 50ms 뒤를 경계로 옛 예약을 줄이고 새 예약을 잇는다. 읽기가 늦어 지나간 부분은 버리고 짧게 키워 들어간다.
- 재생을 시작하기 전에 `prime`이 첫 부분을 읽는다.
- `createSoundBlocks`는 32768프레임 블록을 최대 64개(스테레오 약 16MB) 가진다. 얻은 것이 없는 읽기는 알리지 않아 없는 소리를 되풀이해 읽지 않는다.

## Import And Waveform

`prepareSound`는 PCM WAV 헤더를 읽으면 파일을 그대로 쓰고, 아니면 `OfflineAudioContext`로 48kHz로 풀어 16비트 WAV로 나눠 만든다. `placeSounds`는 소리를 저장한 뒤 `groupPartHistory` 안에서 트랙과 조각을 더한다. `placeRecording({ wav, startTick, trackId, name })`은 녹음이 쓰는 입구이다.

파형은 `peakCache`가 파일을 나눠 읽어 256프레임과 그 32배의 최소·최대 피크를 한 번 구하고, 화면은 보이는 구간만 열마다 `peakRange`로 그린다.

## Editing

조각 액션은 `userEdits.editAudioClips`를 거쳐 파트 수준 히스토리에 들어가며 같은 끌기의 값은 한 단계로 합친다. 파트와 조각을 함께 바꾸는 동작은 `groupPartHistory`로 묶으며, 묶기 전에 늦게 남는 파트 끌기 기록을 먼저 남긴다. 끌기 중의 미리보기는 `audioClipDrag`에만 있고 놓을 때 한 번 반영한다.

## Scenario

- Input: 120 BPM, 2마디(4초)에 놓은 44.1kHz 조각, 48kHz 출력, 4초에서 6초까지 반복
- Steps: 4초에서 재생한다.
- Result: 조각의 0번 프레임이 기준점에서 정확히 울리고, 2초 뒤 범위 끝에서 잘려 다음 회차의 0번 프레임이 빈틈 없이 이어진다.

[Specification](../../specs/audio/90-audio-tracks.md) · [Architecture](../playback/15-playback-architecture.md) · [Overview](../../architecture/10-overview.md) · [Test cases](../../testing/test-cases/audio/90-audio-tracks.md)
