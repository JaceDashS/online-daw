# Connection Lifetime

[SignalingClient.connect](../../../src/core/sync/SignalingClient.ts)는 진행 중인 연결 요청을 공유한다. 소켓 생성 전부터 타이머를 시작하며, 열림 이벤트와 이미 열린 소켓의 즉시 처리는 같은 완료 함수를 호출한다. `disconnect`는 재연결을 해제하고 이전 콜백을 무효화한다. 늦게 도착한 소켓은 닫는다.

```mermaid
flowchart LR
  A[Connect] --> B{Socket opened}
  B -->|Yes| C[Resolve once]
  B -->|Timeout or early close| D[Reject and schedule retry]
  A -->|Disconnect| E[Cancel without retry]
```

- Input: 소켓 생성이 끝나기 전 사용자가 연결을 해제한다.
- Steps: 뒤늦게 소켓이 반환된다.
- Result: 연결 결과는 취소로 유지되고 소켓은 닫힌다.

[Specification](../../specs/collaboration/14-connection-flow.md#connection-lifetime) · [Architecture](../../architecture/20-data-flow.md) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md)

## Failed Join

[CollaborationManager](../../../src/core/sync/CollaborationManager.ts)는 방 참여 요청이나 피어 연결에 실패하면 방 코드와 호스트 ID를 지우고 동기화 구독, 피어 연결, 시그널링과 재시도 타이머를 정리한다. [로컬 파일 열기](../app/30-project-save-load-specification.md#collaboration)가 다시 가능해진다.

[Tests](../../testing/test-cases/collaboration/14-connection-flow.md#failed-join)

## Guest Rejoin

[CollaborationManager](../../../src/core/sync/CollaborationManager.ts)는 방에 새로 참여할 때 게스트용 [WebRTCManager](../../../src/core/sync/WebRTCManager.ts)를 만들고 메시지 수신 함수를 한 번 등록한다. 같은 방에서 피어 연결만 복구할 때는 수신 함수와 게스트의 전송 대기 메시지를 유지한다. 퇴장 시 대기열과 방별 구독은 지우고 화면에 등록된 재생 및 연결 상태 구독은 유지한다. 종료한 연결이나 교체된 매니저에서 늦게 도착한 메시지는 현재 프로젝트에 적용하지 않는다.

```mermaid
flowchart LR
    A[Join or rejoin] --> B[Create guest manager]
    B --> C[Register message handler once]
    C --> D[Receive current snapshot and edits]
    E[Reconnect peer in same room] --> D
```

[Specification](../../specs/collaboration/14-connection-flow.md#guest-rejoin) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#guest-rejoin)

## Guest Connection Replacement

`WebRTCManager.addGuest`는 같은 게스트의 기존 항목을 `removeGuest`로 먼저 정리한다. `removeGuest`는 이벤트 함수를 해제한 뒤 채널과 연결을 닫는다. 상태 함수와 채널 수신 함수, `await` 뒤의 처리는 현재 항목(`PeerInfo`)이 같은지 확인한다.

[Specification](../../specs/collaboration/14-connection-flow.md#guest-connection-replacement) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#guest-connection-replacement)

## Signaling Message Failures

게스트는 offer의 `sdp`에 선택 필드 `attempt`를 넣고 호스트는 answer에 그대로 돌려준다. 값이 현재 시도와 다르거나 `signalingState`가 `have-local-offer`가 아니면 answer를 무시한다. 필드가 없는 이전 클라이언트의 answer는 받는다. offer 처리에 실패하면 만든 연결을 제거한다.

[Specification](../../specs/collaboration/14-connection-flow.md#signaling-message-failures) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#signaling-message-failures)

## Peer Reconnect Attempts

`CollaborationManager.connectToHost`는 offer를 보내기 전에 상태 함수를 등록하고, 보낸 뒤 15초 확인 타이머를 건다. 재시도 함수는 시도가 실패하면 다음 시도를 예약하며, 방이나 매니저가 바뀌면 멈춘다. 대체된 연결의 offer 생성은 오류로 끝난다.

[Specification](../../specs/collaboration/14-connection-flow.md#peer-reconnect-attempts) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#peer-reconnect-attempts)

## Room Registration Errors

`SignalingClient.sendAndAwait`가 성공 action과 `error`의 수신 함수를 등록한 뒤 요청을 보내고, 성공·오류·5초 초과 때 모두 해제한다. `error`에는 `roomCode`가 없을 수 있다.

[Specification](../../specs/collaboration/14-connection-flow.md#room-registration-errors) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#room-registration-errors)

## Late Room Deletion

`SignalingClient.deleteRoom`은 요청 때의 hostToken과 룸 코드가 그대로일 때만 상태와 보관 정보를 지운다.

[Specification](../../specs/collaboration/14-connection-flow.md#late-room-deletion) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#late-room-deletion)

## Snapshot Failure

`SyncManager.applyProjectState`는 성공 여부를 반환한다. 성공했을 때만 `awaitingBaseline`을 해제하고 실패 횟수를 초기화한다.

[Specification](../../specs/collaboration/14-connection-flow.md#snapshot-failure) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#snapshot-failure)

## Host Room Restore

[CollaborationManager](../../../src/core/sync/CollaborationManager.ts)의 `restoreRoomState`는 `Room not found`이면 `disconnect`를 호출한다. `onSessionChange`는 새 룸 코드, 또는 `null`과 종료 문구를 알리며 `CollaborationButtons`가 화면을 맞춘다.

`RoomApiError`의 상태가 409 또는 429이면 `WebRTCManager.getConnectedGuests`로 나눈다. 게스트가 없으면 세션을 끝내고, 있으면 `roomUnavailable`을 켜고 `onRoomAvailabilityChange`를 상태가 바뀔 때만 알린다. 이 상태에서는 `allowJoin`이 실패하고 `kickParticipant`는 서버를 부르지 않는다. 복원에 성공하면 해제한다.

방이 없으면 서버가 `room-closed`를 보낼 수 없다. 따라서 `disconnect`는 REST 삭제를 생략하고 게스트에게 P2P `session-end`를 보낸다. 메시지가 전송되도록 피어 연결은 1초 뒤에 닫는다. 게스트는 호스트가 보낸 `session-end`만 받아 세션을 정리한다. 이 유형을 모르는 이전 게스트는 재연결을 모두 실패한 뒤 "Host disconnected"로 끝난다.

- Input — 연결된 게스트가 있는 호스트의 방 복원이 429로 거절된다.
- Output — 세션은 유지되고 `onRoomAvailabilityChange(false)`가 한 번 호출된다.

[Architecture](../../architecture/20-data-flow.md)

[Specification](../../specs/collaboration/14-connection-flow.md#host-room-restore) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#host-room-restore)

## Guest Signaling Restore

게스트의 `restoreRoomState` 실패는 경고 한 번만 남기며 룸 코드를 지우지 않는다. 서버 조인 정책은 바꾸지 않는다.

[Specification](../../specs/collaboration/14-connection-flow.md#guest-signaling-restore) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#guest-signaling-restore)

## Desktop Socket Ownership

[main](../../../electron/main.ts)의 `ws-connect`는 소켓을 생성 직후 등록하고 요청한 `webContents`에만 이벤트를 보낸다. `did-navigate`와 `destroyed`에서 소켓을 닫고, 창이 닫히면 `mainWindow`를 비운다.

[Specification](../../specs/collaboration/14-connection-flow.md#desktop-socket-ownership) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#desktop-socket-ownership)

## Desktop Socket Events

[preload](../../../electron/preload.ts)는 `wsSetListeners` 전의 이벤트를 보관했다가 순서대로 전달하고, `wsSend` 거절을 `onerror`로 바꾼다. [ElectronTransport](../../../src/transport/ElectronTransport.ts)는 `onmessage` 지정 전 메시지를 보관하며 이미 닫힌 소켓을 열림으로 표시하지 않는다.

[Specification](../../specs/collaboration/14-connection-flow.md#desktop-socket-events) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#desktop-socket-events)

## Shared Broadcast Frames

`WebRTCManager`는 브로드캐스트 메시지를 한 번만 복사해 모든 게스트 대기열이 공유하고, 채널 크기와 프로토콜 조건이 같으면 분할 결과도 한 번만 만든다. 20,000개 노트 파트를 게스트 5명에게 보내는 측정에서 중앙값이 311 ms에서 53 ms로 줄었다.

[Tests](../../testing/test-cases/collaboration/14-connection-flow.md#shared-broadcast-frames)

## Recovered Participant

`CollaborationButtons`는 호스트에서 `connected`가 된 피어가 목록에 없으면 다시 추가한다.

[Specification](../../specs/collaboration/14-connection-flow.md#recovered-participant) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#recovered-participant)

## Host Ends Room

`CollaborationButtons`의 `room-closed` 처리는 `CollaborationManager.disconnect`를 호출한다.

[Specification](../../specs/collaboration/14-connection-flow.md#host-ends-room) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#host-ends-room)

## Host Link Recovery

`CollaborationManager.handleHostState`는 재시도 중의 끊김·실패를 화면에 `connecting`으로 알린다. `attemptP2PReconnect`가 세 번을 모두 쓰면 `closed`를 한 번 알리고 `disconnect`를 호출한다. `WebRTCManager.disconnect(true)`는 협상한 프로토콜 버전을 유지해 대기 중인 큰 편집도 분할 전송한다.

```mermaid
flowchart LR
    A[Disconnected] -->|5 s without recovery| B[Retry 1 to 3]
    F[Failed] --> B
    B -->|Connected| C[New baseline]
    B -->|All used| D[Closed then disconnect]
```

[Specification](../../specs/collaboration/14-connection-flow.md#host-link-recovery) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#host-link-recovery)
