# Connection Lifetime

- Input: 즉시 열리는 소켓과 생성이 지연되는 모의 소켓
- Steps: 열림 이벤트를 중복 전달하고, 열리기 전 종료, 시간 초과, 명시적 종료와 일반 연결 끊김을 각각 재현한다.
- Result: 방 복원은 한 번만 실행된다. 이전 콜백은 새 연결에 영향을 주지 않고, 사용자가 종료하면 자동 재연결하지 않는다. 일반적인 연결 끊김 후에는 재시도한다.
- Test: [electron-transport-tests.ts](../../../../scripts/unit-tests/electron-transport-tests.ts) — signaling settles once, rejects early close and pending platform timeout, and ignores disconnected sockets

[Design](../../../design/collaboration/14-connection-flow.md)

## Failed Join

- Input — 참여를 허용한 방과 시그널링 또는 피어 연결 오류
- Steps — 게스트가 방 참여를 시도하고 각 단계에서 오류를 발생시킨다.
- Result — 연결 자원을 정리하고 방 코드를 해제한다. 로컬 프로젝트 열기가 다시 허용된다.
- Test — [Sync tests](../../../../scripts/sync-tests/index.ts) · [Load rules](../../../specs/app/30-project-save-load-specification.md#collaboration)

## Guest Rejoin

- Input — 별도 Chromium 창의 호스트와 게스트, 최초 한 번만 실패하는 WebRTC 연결 제안
- Steps — 실패 후 같은 화면에서 다시 참여한다. MIDI를 추가하고 퇴장한 뒤 로컬 곡을 열고 다시 참여한다. 호스트가 추가된 트랙의 이름을 바꾸고 재생한 뒤 정지한다.
- Result — 각 재참여 시 게스트는 현재 호스트의 프로젝트를 받고 트랙 이름 변경과 재생 및 정지 상태가 게스트 화면에 반영된다.
- Test — [WebRTC workflow](../../../../e2e/collaboration.spec.ts)

[Specification](../../../specs/collaboration/14-connection-flow.md#guest-rejoin) · [Design](../../../design/collaboration/14-connection-flow.md#guest-rejoin)

## Peer Reconnection

- Input — 전송 대기 중인 편집과 기존 데이터 채널
- Steps — 같은 방에서 피어 연결을 재설정하고 이전 채널과 새 채널에 각각 메시지를 전달한 뒤 퇴장한다.
- Result — 재연결 중인 게스트의 대기열은 유지된다. 새 채널의 메시지만 한 번 처리하며 퇴장 시 대기열을 비운다.
- Test — [Sync tests](../../../../scripts/sync-tests/index.ts) · [Design](../../../design/collaboration/14-connection-flow.md#guest-rejoin)

## Guest Connection Replacement

- Input — 연결된 게스트와 같은 ID의 새 offer
- Steps — 새 offer를 처리한 뒤 이전 연결에서 `failed`를 발생시킨다.
- Result — 이전 연결만 닫히고 새 연결과 게스트 항목은 남는다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a replaced guest connection cannot remove the reconnected one

[Specification](../../../specs/collaboration/14-connection-flow.md#guest-connection-replacement) · [Design](../../../design/collaboration/14-connection-flow.md#guest-connection-replacement)

## Signaling Message Failures

- Input — 잘못된 SDP의 offer, 이전 시도의 answer
- Steps — offer를 처리하고, 연결을 다시 만든 뒤 이전 answer를 전달한다.
- Result — 처리되지 않은 거절과 남은 연결이 없고, 새 연결은 자기 answer만 적용한다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a failed guest offer leaves no peer behind · an answer for an abandoned offer is not applied to the next connection · an answer from an older peer without an attempt tag is still accepted · a rejected signaling handler does not leak an unhandled rejection

[Specification](../../../specs/collaboration/14-connection-flow.md#signaling-message-failures) · [Design](../../../design/collaboration/14-connection-flow.md#signaling-message-failures)

## Peer Reconnect Attempts

- Input — 끊긴 P2P 연결과 끊긴 WebSocket, 응답 없는 offer
- Steps — 재연결 타이머를 진행한다.
- Result — WebSocket이 돌아오면 다음 시도가 offer를 보내고, 응답이 없으면 최초 포함 네 번 뒤 멈춘다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — P2P reconnect keeps its three attempts while signaling is down · an unanswered offer is retried at most three times · disconnect during a reconnect attempt schedules nothing more

[Specification](../../../specs/collaboration/14-connection-flow.md#peer-reconnect-attempts) · [Design](../../../design/collaboration/14-connection-flow.md#peer-reconnect-attempts)

## Room Registration Errors

- Input — `register`·`join`에 `error`로 답하거나 답하지 않는 서버
- Steps — 방을 등록하거나 참가한다.
- Result — 서버 문구로 바로 실패하고 남은 수신 함수가 없다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — register and join surface server errors instead of timing out

[Specification](../../../specs/collaboration/14-connection-flow.md#room-registration-errors) · [Design](../../../design/collaboration/14-connection-flow.md#room-registration-errors)

## Late Room Deletion

- Input — 응답이 지연되는 `DELETE` 요청
- Steps — 호스팅을 끝내고 새 방을 만든 뒤 이전 삭제 응답을 전달한다.
- Result — 새 룸 코드와 hostToken이 남는다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a late room deletion does not clear the next hosting session

[Specification](../../../specs/collaboration/14-connection-flow.md#late-room-deletion) · [Design](../../../design/collaboration/14-connection-flow.md#late-room-deletion)

## Snapshot Failure

- Input — `tracks`가 배열이 아닌 `initial-state`
- Steps — 같은 잘못된 응답을 여섯 번 전달한다.
- Result — 게스트는 계속 차단되고 요청은 최초 포함 네 번만 보낸다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a guest stays blocked after a broken snapshot and gives up after three retries

[Specification](../../../specs/collaboration/14-connection-flow.md#snapshot-failure) · [Design](../../../design/collaboration/14-connection-flow.md#snapshot-failure)

## Host Room Restore

- Input — 서버 재시작 뒤 `Room not found` 또는 다른 룸 코드
- Steps — 호스트의 방 복원을 실행한다.
- Result — 동기화·피어·시그널링이 함께 정리되고 화면이 바뀌거나, 새 룸 코드가 전달된다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a host whose room cannot be restored ends the whole session and tells the UI · a host restored into a new room reports the new code

### Refused With Guests
- Input — 게스트가 연결된 호스트, 429 또는 409로 거절되는 복원
- Steps — 복원을 두 번 실행하고 조인 허용과 강퇴를 시도한다.
- Result — 세션과 동기화가 유지되고 알림은 한 번이다. 조인 허용은 실패하고 강퇴는 P2P 연결만 끊는다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a refused restore keeps the session of connected guests and warns once · [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps connected guests when the lost room cannot be recreated

### Refused Without Guests
- Input — 게스트가 없는 호스트, 429 또는 409로 거절되는 복원
- Steps — 복원을 실행한다.
- Result — 세션이 끝나고 서버가 알려 준 이유가 표시된다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a refused restore without guests ends the session with the server reason

### Temporary Failure
- Input — 네트워크 오류, 503, 시간 초과
- Steps — 복원을 실행한다.
- Result — 게스트 유무와 관계없이 세션과 룸 코드가 유지된다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — network errors, server errors and timeouts keep the session as before

### Later Restore Succeeds
- Input — 룸 코드를 쓸 수 없는 호스트
- Steps — 다음 재연결의 복원이 같은 코드 또는 새 코드로 성공한다.
- Result — 코드를 다시 쓸 수 있고, 새 코드면 화면에 전달된다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a later successful restore brings back or replaces the room code

### Stop Hosting Without Room
- Input — 룸 코드를 쓸 수 없고 게스트가 연결된 호스트
- Steps — Stop Hosting을 누른다.
- Result — 게스트에게 "The host has ended the session"이 표시되고 서버 삭제 요청은 보내지 않는다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — stopping a host with an unusable room tells guests over P2P and skips the server deletion · a guest ends the session when the host says it is over · [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps connected guests when the lost room cannot be recreated

[Specification](../../../specs/collaboration/14-connection-flow.md#host-room-restore) · [Design](../../../design/collaboration/14-connection-flow.md#host-room-restore)

## Guest Signaling Restore

- Input — 조인이 닫힌 방 또는 사라진 방
- Steps — 게스트의 방 복원을 실행한다.
- Result — 룸 코드와 P2P 자원이 유지되고 오류 로그가 없다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a guest that cannot rejoin signaling keeps its P2P session

[Specification](../../../specs/collaboration/14-connection-flow.md#guest-signaling-restore) · [Design](../../../design/collaboration/14-connection-flow.md#guest-signaling-restore)

## Desktop Socket Ownership

- Input — 열렸거나 연결 중인 소켓
- Steps — 렌더러 새로고침 또는 파괴 이벤트를 발생시킨다.
- Result — 서버 연결이 닫히고 파괴된 렌더러에 메시지를 보내지 않는다.
- Test: [electron-tests.ts](../../../../scripts/sync-tests/electron-tests.ts) — sockets of a reloaded renderer are closed, including ones still connecting · a destroyed renderer closes its sockets and receives no more events

[Specification](../../../specs/collaboration/14-connection-flow.md#desktop-socket-ownership) · [Design](../../../design/collaboration/14-connection-flow.md#desktop-socket-ownership)

## Desktop Socket Events

- Input — 등록 전에 도착한 메시지·종료, 거절되는 전송
- Steps — 연결한 뒤 수신 함수를 지정하고 메시지를 보낸다.
- Result — 메시지가 순서대로 전달되고 종료·전송 실패가 상태와 오류로 나타난다.
- Test: [electron-tests.ts](../../../../scripts/sync-tests/electron-tests.ts) — events that arrive before listeners are delivered, and a failed send is reported · a socket that closes before the listeners are set is not reported as open

[Specification](../../../specs/collaboration/14-connection-flow.md#desktop-socket-events) · [Design](../../../design/collaboration/14-connection-flow.md#desktop-socket-events)

## Shared Broadcast Frames

- Input — 분할이 필요한 메시지와 게스트 세 명
- Steps — `broadcastToAll`을 호출한다.
- Result — 세 채널이 같은 프레임을 받고 원본 메시지가 복원된다.
- Test: [index.ts](../../../../scripts/sync-tests/index.ts) — WebRTCManager: a broadcast is encoded once and shared by every guest

[Design](../../../design/collaboration/14-connection-flow.md#shared-broadcast-frames)

## Recovered Participant

- Input — P2P로 연결된 게스트 한 명
- Steps — 호스트 연결에 `disconnected` 뒤 `connected`를 발생시킨다.
- Result — 참가자 수가 2로 유지된다.
- Test: [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps the toolbars consistent after a link drop and after the host ends the room

[Specification](../../../specs/collaboration/14-connection-flow.md#recovered-participant) · [Design](../../../design/collaboration/14-connection-flow.md#recovered-participant)

## Host Ends Room

- Input — 참가 중인 게스트
- Steps — 호스트가 Stop Hosting을 누른 뒤 게스트가 로컬 JSON을 연다.
- Result — 종료 안내가 표시되고 파일이 열린다.
- Test: [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps the toolbars consistent after a link drop and after the host ends the room

[Specification](../../../specs/collaboration/14-connection-flow.md#host-ends-room) · [Design](../../../design/collaboration/14-connection-flow.md#host-ends-room)

## Host Link Recovery

### Retry Succeeds
- Input — 연결된 게스트의 호스트 연결
- Steps — 연결을 `failed`로 만들고 첫 재시도가 성공하게 한다.
- Result — 세션이 유지되고 새 기준을 요청하며 이후 호스트 편집이 보인다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a successful retry keeps the session and asks for a new baseline · [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps a guest session through a peer retry and ends it when retries are used up

### Short Disconnect
- Input — 3초 뒤 회복하는 `disconnected`
- Steps — 끊김과 회복을 차례로 발생시킨다.
- Result — 새 offer와 세션 종료가 없다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a short disconnect that recovers by itself keeps the connection

### Retries Used Up
- Input — 모든 재시도가 실패하는 게스트
- Steps — 세 번의 재시도를 진행한 뒤 로컬 파일을 열고 다시 참가한다.
- Result — "Host disconnected"가 한 번 표시되고 파일 열기와 참가가 가능하다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — used up retries end the session once · [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps a guest session through a peer retry and ends it when retries are used up

### Leave During Retry
- Input — 재시도를 기다리는 게스트
- Steps — Leave를 누르고 시간을 진행한다.
- Result — 추가 offer와 세션 상태 변화가 없다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — leaving during a retry cancels every timer · [collaboration.spec.ts](../../../../e2e/collaboration.spec.ts) — keeps a guest session through a peer retry and ends it when retries are used up

### Queued Edit and Kicked Guest
- Input — 재연결 중 쌓인 큰 편집, 강퇴한 참가자의 새 offer
- Steps — 새 채널을 열고, 호스트에 offer를 전달한다.
- Result — 편집은 분할 전송되고 offer에는 답하지 않는다.
- Test: [connection-tests.ts](../../../../scripts/sync-tests/connection-tests.ts) — a queued large edit survives a peer reconnect · a kicked guest cannot reconnect with a new offer

[Specification](../../../specs/collaboration/14-connection-flow.md#host-link-recovery) · [Design](../../../design/collaboration/14-connection-flow.md#host-link-recovery)
