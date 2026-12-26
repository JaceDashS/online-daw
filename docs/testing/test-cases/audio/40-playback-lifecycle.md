# Playback Lifecycle Scenarios

- Code: `src/core/audio/AudioEngine.ts` (`previewNote`, `stopPreview`, `ensureReady`, `scheduleNote`, `scheduleAfterSampleLoad`, `invalidatePendingSampleRetries`, `stopAll`), `src/core/audio/PlaybackController.ts` (`seek`, `resetSchedule`).
- Related documentation: [Playback Lifecycle](../../../design/audio/40-playback-lifecycle.md) · [Batch Sample Loading](../../../design/playback/60-batch-sample-loading.md).

## Resume Active Notes

- Input: Notes spanning 0–2 s and 1–3 s, plus a note ending at 1 s.
- Steps: Start, resume and seek at 1 s. Advance the scheduler again.
- Result: The first two notes play once per transport reset for 1 s and 2 s respectively. The expired note stays silent.
- Test: [playback-live-edit-tests.ts](../../../../scripts/unit-tests/playback-live-edit-tests.ts) — start seek and resume recover active notes once and reconcile startup lead edits

## Changes Before Audible Start

- Input: A resumed note waiting for the audio clock to reach the transport start.
- Steps: Apply an unrelated edit, then delete the note before sound starts.
- Result: The edit leaves the pending voice intact. Deletion cancels it before it can sound.
- Test: [playback-live-edit-tests.ts](../../../../scripts/unit-tests/playback-live-edit-tests.ts) — start seek and resume recover active notes once and reconcile startup lead edits

## Sample Retry At Resume

- Input: A note whose original onset is past and whose sample is still loading.
- Steps: Finish decoding before the resumed start in one run and after the scheduling deadline in another.
- Result: Only the first run starts a source. Its offset accounts for the elapsed time and playback rate.
- Test: [audio-engine-lifecycle-tests.ts](../../../../scripts/unit-tests/audio-engine-lifecycle-tests.ts) — resumed samples use remaining duration and retry before their effective onset

## Removed Tracks

- Input: 두 트랙, 미리듣기와 공유 샘플이 있는 엔진
- Steps: 한 트랙을 100회 생성하고 삭제한다. 디코딩 중 ID를 재사용하거나 정지 상태에서 빈 프로젝트로 교체한다.
- Result: 삭제한 트랙의 노드와 예약이 남지 않는다. 다른 트랙과 미리듣기는 유지되고 이전 디코딩으로 삭제된 트랙이 다시 생성되지 않는다.
- Test: [audio-engine-lifecycle-tests.ts](../../../../scripts/unit-tests/audio-engine-lifecycle-tests.ts) — 100 deleted track cycles release nodes effects voices and gates while preserving other tracks and previews · deleted track decode cannot recreate nodes after same ID reuse and unrelated retries survive
- Test: [playback-live-edit-tests.ts](../../../../scripts/unit-tests/playback-live-edit-tests.ts) — track deletion and stopped project replacement release stale audio resources

## Repeated Preview Of The Same Pitch

- Input: A piano key or note at MIDI 60 previewed twice within 10 ms (fast double click or a drag that returns to the same pitch).
- Steps: The first `previewNote(60)` starts a source. The second call frees the slot and schedules a 10 ms fade on the audio clock for the old voice. The new voice takes the slot. Release calls `stopPreview(60)`.
- Result: The newest piano preview stops within the 10 ms fade on release. The old voice's `onended` callback cannot remove the new entry.

## Preview Released Before Its Sample Is Decoded

- Input: A pitch whose sample is not cached yet. The key is pressed and released (or `stopAll()` runs) before decoding finishes.
- Steps: `previewNote` stores a request token for the pitch before its first await. `stopPreview` (key-up), `stopAll()` and `dispose()` remove the token. After readiness and after decoding, `previewNote` checks the token and the audio context again before creating a source.
- Result: No voice starts after the release. If the engine was disposed meanwhile, nothing dereferences the cleared context.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "cold preview released before decode never starts a voice", "stopAll before decode cancels a pending preview".

## Two Cold Presses And One Release On The Same Pitch

- Input: An uncached pitch pressed twice quickly, then released once, with decoding finishing after the release.
- Steps: The second press replaces the first press's token. The release removes the second token.
- Result: Neither request starts a voice, so no unaddressable preview is left ringing. When decoding finishes between the second press and the release, only the second press sounds and the release stops it.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "two cold presses and one release on the same pitch start nothing", "only the latest of two presses sounds when decode finishes before release".

## Engine Readiness Retry After A Failed Load

- Input: The piano SFZ request fails once (offline or blocked), then succeeds.
- Steps: Press play, which runs `ensureReady()` and rejects. Restore the network and press play again.
- Result: The second play prepares the engine and sounds. The failed `readyPromise` is not reused. The same applies when `AudioContext` is unavailable: the call returns without caching a ready state.

See [Sample Decoding Test Cases](10-sample-decoding.md) for bundled decoder failures and context replacement.

## Unmuted Track Whose Samples Were Never Loaded

- Input: A project with a drum track that is muted when playback starts, so its samples are not prefetched. During playback the track is unmuted while the next drum hit is at least a short decode time ahead.
- Steps: The mute change rebuilds the schedule from the current position. `scheduleNote()` finds no buffer, so `scheduleAfterSampleLoad()` loads it and calls `scheduleNote()` again once it is decoded.
- Result: The hit sounds at its scheduled time if decoding finished at least 5 ms before its start time. If decoding finishes after its start time, that hit is skipped instead of sounding late. Later hits play normally.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "a scheduled note retries once after its sample loads in time" (engine level; the unmute flow itself is a manual check).

## Seek While A Sample Is Loading

- Input: A note waiting for its sample to load. The user seeks; the audio context resume takes a moment.
- Steps: `seek()` calls `stopAll()` synchronously before its first await, which stops old voices and advances the stop generation. `resetSchedule()` also calls `invalidatePendingSampleRetries()` for every full schedule rebuild.
- Result: The old note never starts, even if its decode finishes during the seek wait. Notes at the new position schedule normally, including their own load retries.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "a schedule rebuild discards a pending sample retry" (engine level; the seek ordering in `PlaybackController` is checked in code).

## No Sound After Stop While A Sample Is Loading

- Input: A note waiting for its sample to load, then the user presses stop or seeks.
- Steps: `stopAll()` increments `stopGeneration`. The load finishes afterwards.
- Result: The waiting note is discarded and makes no sound.
- Test: `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → "stopAll discards a pending sample retry".
# Metronome seek and disposal

- Input: Playback with metronome beats already submitted ahead of the playhead.
- Steps: Seek backwards, resume through the same beat, then dispose the controller.
- Result: Sounding beats fade for up to 5 ms, future beats are cancelled immediately, and revisited beats play once. See [Transport Interruption Test Cases](20-transport-interruption.md).

## Edits before the next scheduling window

- Input: A running transport or a start waiting for sample prefetch.
- Steps: Replace the project during prefetch; after startup add a note exactly at the window end, remove another future note, then change tempo.
- Result: The replacement mixer and notes are used; surviving future notes play once at the edited times.
## Removing one queued unison

- Input: Two identical notes scheduled for the future, either in the lookahead window or resuming at the same position during startup.
- Steps: Delete just one unison before its start, including while its sample is still decoding.
- Result: Only one unison sounds, no removed voice starts after decoding, and the ringing note continues.
- Test: [playback-live-edit-tests.ts](../../../../scripts/unit-tests/playback-live-edit-tests.ts) — live tail edits, tempo change and project replacement during prefetch · start seek and resume recover active notes once and reconcile startup lead edits

## Playback Clock After Cleanup

- Input: A subscribed playhead, a configured tick interval and a resource cleanup (React StrictMode remount, router leave and return, or back-forward cache).
- Steps: Terminate the clock worker, send the next clock command and deliver a tick from the new worker.
- Result: The existing subscriber receives the tick and the new worker uses the configured interval.
- Test: [playback-clock-tests.ts](../../../../scripts/unit-tests/playback-clock-tests.ts) — playback clock survives worker cleanup

## Backward Seek Within One Millisecond

- Input: Two positions set within the same millisecond, 5 s and then 0 s.
- Steps: Start the playback time store.
- Result: The playhead starts at 0 s. Only worker clock ticks are throttled, never an explicit position.
- Test: [playback-clock-tests.ts](../../../../scripts/unit-tests/playback-clock-tests.ts) — same-millisecond backward seek

## Metronome Tick Bookkeeping

- Input: A long session in which the audio clock is far ahead of the timeline, with more than 1000 scheduled beats.
- Steps: Request a beat that was just scheduled.
- Result: It is not scheduled twice, and tick sounds are generated once per audio context.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — Metronome keeps recent tick keys when the audio clock is far ahead of the timeline

## Play While The Context Is Being Recreated

- Input: A latency change or cleanup whose `AudioContext.close()` has not finished.
- Steps: Call `ensureReady()` (play or preview) before the close resolves.
- Result: The call waits for disposal and then prepares a new context.
- Test: [audio-engine-lifecycle-tests.ts](../../../../scripts/unit-tests/audio-engine-lifecycle-tests.ts) — ensureReady during dispose waits for the close and prepares a new context

- Input: 50 previews of the same pitch 2 ms apart.
- Steps: Deliver the endings of the replaced voices, then release the key.
- Result: Only the newest voice remains and the release stops it.
- Test: [audio-engine-lifecycle-tests.ts](../../../../scripts/unit-tests/audio-engine-lifecycle-tests.ts) — repeated preview of one pitch leaves a single voice that key-up releases

## Page Hidden And Restored

- Input: A running transport when the page fires `pagehide`, then is restored from the back-forward cache.
- Steps: Restore the page and press Play.
- Result: The transport shows paused at the last position and Play starts it again.
- Test: [transport-lifecycle.spec.ts](../../../../e2e/transport-lifecycle.spec.ts) — stops the transport on pagehide and plays again after a back-forward cache restore

## Cancelled Page Leave

- Input: A running transport when the page fires `beforeunload` and the user stays.
- Steps: Wait after the event.
- Result: The transport keeps playing.
- Test: [transport-lifecycle.spec.ts](../../../../e2e/transport-lifecycle.spec.ts) — keeps playing when leaving the page is cancelled

## Stop While Playing Returns To Start

- Input: 2초 넘게 재생 중이며, Stop 뒤 클럭 Worker의 응답이 화면 갱신보다 늦게 도착하는 상태.
- Steps: Stop을 누르고 재생 위치를 본 뒤, Worker 응답을 전달하고 Play를 누른다.
- Result: 응답 전후 모두 위치가 `0:00.00`이고 처음부터 재생한다.
- Test: [transport-stop.spec.ts](../../../../e2e/transport-stop.spec.ts) — returns to the start when Stop follows play

## Stop After Pause

- Input: 2초 넘게 재생하다가 일시정지한 상태.
- Steps: 일시정지 위치를 확인한 다음 Stop과 Play를 차례로 누른다.
- Result: 일시정지는 위치를 유지하고, Stop 뒤에는 처음부터 재생한다.
- Test: [transport-stop.spec.ts](../../../../e2e/transport-stop.spec.ts) — keeps the position on pause and returns to the start when Stop follows it

## Stop After Jumping Past The Song End

- Input: 재생 중에 눈금자를 눌러 곡 끝 너머로 이동한 상태.
- Steps: Stop을 누른 다음 Play를 누른다.
- Result: 위치가 `0:00.00`이고 처음부터 재생한다.
- Test: [transport-stop.spec.ts](../../../../e2e/transport-stop.spec.ts) — returns to the start when Stop follows a jump past the song end during playback

## Stop During Playback Preparation

- Input: 눈금자로 옮긴 위치에서 Play를 눌렀고 오디오 준비가 아직 끝나지 않은 상태.
- Steps: Stop을 누른 다음 Play를 누른다.
- Result: 위치가 `0:00.00`이고 처음부터 재생한다.
- Test: [transport-stop.spec.ts](../../../../e2e/transport-stop.spec.ts) — returns to the start when Stop is pressed while playback is still preparing

## Clock Report While Not Running

- Input: 1.5초에 멈춘 상태에서 늦은 Worker 보고 1.55초와 0초가 도착한다.
- Steps: 저장소가 두 보고를 차례로 받는다.
- Result: 재생 위치는 1.5초 그대로다.
- Test: [playback-clock-tests.ts](../../../../scripts/unit-tests/playback-clock-tests.ts) — late clock reports are ignored while not running

## Resume After A Late Pause Reply

- Input: 재생 중이며, Worker의 일시정지 응답이 저장한 위치보다 50ms 뒤의 값으로 늦게 도착하는 상태.
- Steps: Pause를 누르고 응답을 전달한 다음 Play를 누른다. 다섯 번 반복한다.
- Result: 일시정지 위치가 그대로이고 매번 재생이 이어진다.
- Test: [transport-pause.spec.ts](../../../../e2e/transport-pause.spec.ts) — keeps the paused position and resumes after a late pause reply
- Test: [transport-pause.spec.ts](../../../../e2e/transport-pause.spec.ts) — resumes through several rounds

## Play Before The Pause Reply

- Input: Pause를 눌렀고 Worker 응답이 아직 도착하지 않은 상태.
- Steps: Play를 누른 뒤 응답을 전달한다.
- Result: 재생이 이어진다.
- Test: [transport-pause.spec.ts](../../../../e2e/transport-pause.spec.ts) — resumes when Play is pressed before the pause reply arrives

## Seek While Paused Then Play

- Input: 일시정지 상태. Worker 응답이 위치 이동보다 먼저 또는 나중에 도착한다.
- Steps: 눈금자를 눌러 위치를 옮기고 Play를 누른다.
- Result: 늦은 응답과 관계없이 옮긴 위치에서 재생한다.
- Test: [transport-pause.spec.ts](../../../../e2e/transport-pause.spec.ts) — plays from a seek made while paused, after the pause reply
- Test: [transport-pause.spec.ts](../../../../e2e/transport-pause.spec.ts) — plays from a seek made while paused, before the pause reply

## Space Key Toggling

- Input: 재생 중이며 Worker의 일시정지 응답이 늦는 상태.
- Steps: Space로 일시정지하고 다시 재생하기를 세 번 반복한다.
- Result: 매번 재생이 이어진다.
- Test: [transport-pause.spec.ts](../../../../e2e/transport-pause.spec.ts) — resumes when toggled with the Space key

## Seek While Playback Is Preparing

- Input: Play를 눌렀고 오디오 준비가 아직 끝나지 않은 상태.
- Steps: 눈금자를 눌러 위치를 옮긴다.
- Result: 옮긴 위치에서 재생이 진행한다.
- Test: [transport-pause.spec.ts](../../../../e2e/transport-pause.spec.ts) — plays from a seek made while playback is still preparing

## Partner Pause Play And Stop

- Input: 협업 세션에 참가한 상태에서 Worker 응답이 늦는다.
- Steps: 상대가 일시정지한 뒤 상대 또는 이쪽에서 재생하고, 마지막에 상대가 정지한다.
- Result: 재생이 이어지고, 정지는 Worker 응답 전에도 `0:00.00`을 보여 준다.
- Test: [transport-pause.spec.ts](../../../../e2e/transport-pause.spec.ts) — follows a partner through pause, play and stop when clock replies are late

## Clock Worker Starts Late

- Input: 0초 또는 반복 구간 1–2초 안의 1.5초에서 재생을 시작하고, Worker가 `start`를 800ms 늦게 받는다.
- Steps: 16ms 프레임을 진행하며 표시 위치를 오디오 기준점의 위치와 비교한다.
- Result: 위치는 오디오를 따르고, 반복으로 되돌아갈 때 말고는 뒤로 가지 않는다.
- Test: [playback-clock-tests.ts](../../../../scripts/unit-tests/playback-clock-tests.ts) — the position follows the audio when the worker starts 800 ms late
- Test: [transport-clock.spec.ts](../../../../e2e/transport-clock.spec.ts) — follows the audio clock and never goes back when the clock worker starts late

## Late And Bursty Clock Ticks

- Input: 재생 중 Worker의 틱이 600ms 동안 쌓였다가 한꺼번에, 100ms 늦게 도착한다. 반복이 켜진 경우도 같다.
- Steps: 프레임을 진행하며 표시 위치를 확인한다.
- Result: 위치가 뒤로 가지 않고 오디오 위치를 유지한다.
- Test: [playback-clock-tests.ts](../../../../scripts/unit-tests/playback-clock-tests.ts) — late and bursty ticks do not move the position back

## Frame Stamped Before The Start

- Input: 애니메이션 프레임의 시각이 재생 기준 시각보다 100ms 이르다.
- Steps: 0초, 일반 시작 위치, 반복 안의 시작 위치에서 각각 프레임을 처리한다.
- Result: 시작 위치와 0초보다 앞을 보여 주지 않고, 시간 글자에 음수가 없다.
- Test: [playback-clock-tests.ts](../../../../scripts/unit-tests/playback-clock-tests.ts) — a frame stamped before the start
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — playback time text never prints negative parts

## Audio Anchor Already Passed

- Input: 화면 클럭을 시작할 때 오디오 앵커가 200ms 전에 지났다.
- Steps: 3초에서 시작하고 프레임을 진행한다.
- Result: 위치가 3.2초에서 이어진다.
- Test: [playback-clock-tests.ts](../../../../scripts/unit-tests/playback-clock-tests.ts) — the clock catches up with an anchor that has already passed

## Reply To An Earlier Command

- Input: 일시정지 직후 다시 재생했고, Worker가 두 명령의 응답을 그 뒤에 보낸다.
- Steps: 일시정지 응답과 새 틱을 차례로 전달한다.
- Result: 이전 명령의 응답은 버리고 위치는 오디오를 따른다.
- Test: [playback-clock-tests.ts](../../../../scripts/unit-tests/playback-clock-tests.ts) — replies to earlier commands do not move the position
