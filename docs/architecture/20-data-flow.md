# Data Flow

The editor uses the platform REST API to create and manage collaboration rooms. After joining, the client uses the room socket for live collaboration signals. The playback engine schedules audio from the editor state on the client.

```mermaid
flowchart LR
    A[Editor] --> B[Platform room REST API]
    A[Editor] --> C[Room socket]
    A[Editor] --> D[Local playback engine]
```

The browser uses fetch for platform HTTP requests. In Electron, [desktop HTTP](../design/app/50-desktop-http.md) carries requests and cancellation messages through the preload bridge to the main process.

See [Architecture Overview](10-overview.md).

## Page Lifecycle

복구 사본은 탭이 숨겨질 때와 `beforeunload`, `pagehide`에서 바로 쓰기를 시도한다. [Project Recovery](../design/app/70-project-recovery.md)

오디오 엔진과 워커는 페이지가 실제로 사라지는 `pagehide`(persisted가 false)와 DAW 화면 해제 때만 정리한다. 취소될 수 있는 `beforeunload`와 뒤로/앞으로 캐시에 보관되는 `pagehide`에서는 유지한다.

- Input: 재생 중 취소된 새로고침
- Steps: 리소스를 정리하지 않는다.
- Result: 재생이 끊기지 않는다.
- Test: [Sequencer E2E](../../e2e/sequencer.spec.ts)
