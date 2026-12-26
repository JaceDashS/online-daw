# Audio Tracks

[Specification](../../../specs/audio/90-audio-tracks.md) · [Design](../../../design/audio/90-audio-tracks.md)

## Read And Repair

- Input: 형식이 어긋난 조각, 악기 트랙의 조각, 겹치는 ID가 섞인 파일
- Steps: 곡을 연다.
- Result: 읽을 수 없는 항목만 버리고 수를 알린 뒤 곡이 열린다. 선택 값은 기본값이 된다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a clip entry is read, filled with defaults and refused when unreadable", "repair keeps clips of audio tracks and counts the rest", "a damaged song opens with the unreadable audio left out"

## Trim And Split

- Input: 3초 조각
- Steps: 왼쪽과 오른쪽을 다듬고 가운데서 나눈 뒤 다시 늘린다.
- Result: 남은 부분의 소리는 제자리에 있고 원본 길이까지 되돌아온다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "trimming and splitting keep the sound where it was"

## Fades And Gain

- Input: 음량 0.5, 페이드 인과 아웃이 있는 조각
- Steps: 음량 곡선을 구한다.
- Result: 음량과 페이드를 곱하고 자른 자리에 3ms 페이드가 있다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "the envelope applies gain, fades and short fades at cuts"

## Read Slices

- Input: 끝이 잘린 WAV와 블록 경계에 걸친 범위
- Steps: 범위로 읽는다.
- Result: 있는 프레임만 읽고 블록 수는 한도를 넘지 않으며 없는 소리를 되풀이해 읽지 않는다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "WAV frames are read by range and a truncated file keeps what it has", "sound blocks cross block edges, stay bounded and do not spin on a missing sound"

## Joined Slices

- Input: 44.1kHz 소리와 48kHz 출력
- Steps: 0.5초씩 만들어 이어 붙인다.
- Result: 한 번에 만든 결과와 샘플이 같고 끊김이 없다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "slices join into the same samples as one render, also across sample rates"; [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "slices of a 44100 Hz file at a 48000 Hz context render like one piece"

## Scheduled Frames

- Input: 가짜 시계와 조각
- Steps: 처음부터 재생하고 중간으로 옮겨 재생한다.
- Result: 기준점에서 샘플 단위로 시작하고, 중간에서는 그 샘플부터 짧게 키워 들어간다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "playback is exact to the sample from the anchor and across slices", "seeking into the middle starts at that sample with a short fade"

## Loop

- Input: 반복 범위를 넘는 조각
- Steps: 여러 회차를 재생한다.
- Result: 범위 끝에서 잘리고 회차 사이에 빈틈이 없다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a loop cuts at its end and repeats without gap over many passes"; [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "clips keep playing through a loop"

## Change While Playing

- Input: 재생 중인 조각
- Steps: 지우거나 바꾼다.
- Result: 예약한 소리가 풀리고 새 모양이 이어진다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "removing or changing a clip while playing releases what was scheduled"

## Mixer

- Input: 재생 중인 오디오 트랙
- Steps: 뮤트와 솔로를 바꾼다.
- Result: 미터와 소리가 악기 트랙처럼 따른다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "clips go through the track meter and follow mute and solo while playing"

## Undo Order

- Input: 파트와 조각 편집
- Steps: 더하기, 이동, 나누기, 삭제, 값 끌기를 하고 되돌린다.
- Result: 한 동작이 한 단계이며 파트와 순서를 같이 쓴다. 트랙을 지우고 되돌리면 조각도 돌아온다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "adding, moving, splitting and deleting clips share the part undo order", "drag values of one gesture are one step", "removing an audio track takes its clips and undo brings both back", "new tracks with clips are one step"

## Track Kinds

- Input: 악기 트랙과 오디오 트랙
- Steps: 서로의 트랙에 놓으려 한다.
- Result: 조각과 파트는 다른 종류의 트랙에 놓이지 않는다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "clips stay off instrument tracks and parts off audio tracks"

## Clipboard

- Input: 함께 고른 파트와 조각
- Steps: 복사, 잘라내기, 붙여넣기, 복제한다.
- Result: 간격을 지키며 함께 처리하고 실행 취소 한 번이다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "copy, cut, paste and duplicate handle parts and clips together"; [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "copy, paste, duplicate, box selection with MIDI parts and moving to another audio track"

## Sound Usage

- Input: 지운 조각과 잘라낸 조각
- Steps: 저장할 소리를 구한다.
- Result: 실행 취소, 다시 실행, 붙여넣기로 되살아날 수 있는 소리가 남는다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "sounds stay in use while undo or the clipboard can bring them back"

## Meter Change

- Input: 2마디의 조각
- Steps: 박자를 바꾼다.
- Result: 시작은 마디를 따르고 길이는 그대로다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a meter change moves clip starts by measure and keeps their length"

## Midi Export

- Input: 오디오 트랙이 있는 곡
- Steps: MIDI로 내보낸다.
- Result: 오디오 트랙은 빠진다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "MIDI export leaves audio tracks out"

## Add Audio Track

- Input: 빈 곡
- Steps: 추가 버튼에서 Audio를 고르고 레인을 두 번 누른다.
- Result: 오디오 트랙이 생기고 악기 선택 대신 Import가 있으며 파트는 생기지 않는다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "the plus button offers both kinds and an audio track replaces the instrument choice"

## Edit In The Arrangement

- Input: 가져온 WAV
- Steps: 이동, 다듬기, 나누기, 페이드, 음량, 삭제를 하고 되돌린다.
- Result: 각 동작이 실행 취소 한 번이다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "import, move, trim, split, fade, gain and delete are each one undo step"

## Drop

- Input: 끌어 놓은 WAV
- Steps: 오디오 트랙 위와 그 밖에 놓는다.
- Result: 오디오 트랙에는 놓은 위치에, 그 밖에는 새 트랙에 놓인다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "dropping onto an audio track places the clip there and elsewhere makes a track"

## Undecodable File

- Input: 깨진 MP3
- Steps: 가져온다.
- Result: 이유를 알리고 아무것도 더하지 않는다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "a file that cannot be decoded is reported and nothing is added"

## Save And Missing Sound

- Input: 조각이 있는 곡
- Steps: 폴더에 저장해 다시 열고, 소리 파일을 지운 폴더도 연다.
- Result: 조각이 돌아오고, 없는 소리는 표시한다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "a clip survives saving to a folder and opening it again, and a lost sound is marked"

## Room Sync

- Input: 두 동기화 관리자
- Steps: 트랙과 조각을 더하고 바꾸고, 초기 상태를 보낸다. 조각이 트랙보다 먼저 오기도 한다.
- Result: 양쪽이 같아지고 소리 정보가 함께 가며 지운 조각은 되살아나지 않는다.
- Test: [sync-tests](../../../../scripts/sync-tests/index.ts) → "audio tracks and clip edits reach the other side in both directions", "a clip that arrives before its track waits for it, and a late update does not revive a removed clip", "the initial snapshot carries audio tracks, clips and sound information"

## Inaudible Split

- Input: 이어지는 사인파 조각, 출력과 같거나 다른 파일 샘플레이트
- Steps: 처음부터 또는 재생 중에 나눈 뒤 렌더한다. 그 뒤 한쪽을 옮기거나 다듬거나 음량을 바꾼다.
- Result: 나누기만 하면 샘플이 같고, 바꾸면 자른 자리의 페이드가 돌아온다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a split sounds exactly like the unsplit clip until one half changes"

## Pending History

- Input: 기록이 아직 남지 않은 파트 끌기
- Steps: 곧바로 조각과 파트를 함께 지우고 두 번 되돌린다.
- Result: 삭제와 끌기가 각각 한 단계로 돌아온다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a group does not swallow an edit whose history is still pending"

## Stray File Drop

- Input: 툴바, 트랙 목록, 화면 빈 곳에 놓은 파일
- Steps: 파일을 끌어 놓는다.
- Result: 앱을 떠나지 않고 아무것도 더하지 않는다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "a file dropped outside the arrangement does not make the browser leave the app"

## Count In

- Input: 시작 위치에 걸친 조각, 메트로놈이 켜진 녹음
- Steps: 녹음을 시작한다.
- Result: 조각은 예비 박이 끝나는 샘플부터 울린다.
- Test: [audio-clip-tests.ts](../../../../scripts/unit-tests/audio-clip-tests.ts) → "a count-in plays no clip"; [midi-recording.spec.ts](../../../../e2e/midi-recording.spec.ts) → "the count-in plays no audio clip"

## Default Buffer Size

- Input: 2048 버퍼, 같은 위치의 노트와 조각
- Steps: 재생한다.
- Result: 같은 샘플에서 시작한다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "clips start on the same sample as notes at the default buffer size"

## Buffer Size Change

- Input: 긴 조각
- Steps: 재생 중에 버퍼 크기를 바꾸고 멈췄다 재생한다. 정지한 상태에서도 바꾸고 재생한다.
- Result: 새 오디오 컨텍스트의 지금 시각에 맞춰 이어서 예약한다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "clips continue after the buffer size changes during playback and while stopped"

## Import While Playing

- Input: 재생 중 Import Audio
- Steps: 메뉴를 누르고 잠시 뒤에 파일을 고른다.
- Result: 누른 순간의 재생 위치에 놓인다.
- Test: [audio-tracks.spec.ts](../../../../e2e/audio-tracks.spec.ts) → "a file imported during playback lands at the playhead"

## One Hour Sound

- Input: 605 MB WAV (44.1kHz 스테레오 16비트, 1시간)
- Steps: 가져온 뒤 재생하고 가운데로 옮긴다.
- Result: 곧바로 소리가 나고 메모리가 파일 크기만큼 늘지 않는다. 자동 테스트는 없고 측정값은 [One hour playback](../../../benchmarks/50-audio-clip-memory.md)에 있다.
