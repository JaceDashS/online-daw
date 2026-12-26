# 연결 플로우

**Document Version**: 2.0  
**Software Version**: 0.1.0  
**Last Updated**: 2026-11-03

> 2026-11-03에 jace-s 계약(`9416e01`)과 `src/core/sync`, `CollaborationButtons.tsx` 기준으로 다시 작성했습니다. 경로는 `https://api.jace-s.com` 기준입니다. API 상세는 [서버 API](13-server-api.md)를 따릅니다.

---

## Connection Lifetime

연결 시도는 한 번만 완료되며 재연결마다 방을 최대 한 번 복원한다. 10초 동안 연결되지 않거나 열리기 전에 닫힌 소켓은 실패로 처리한다. 사용자가 명시적으로 종료한 뒤에는 이전 연결 요청으로 자동 재접속하지 않는다.

- Input: 이미 열린 소켓을 반환하고 열림 이벤트도 전달하는 Electron 환경
- Steps: 기존 방에 재연결한다.
- Result: 기존 방의 복원 요청은 한 번만 실행된다.

[Design](../../design/collaboration/14-connection-flow.md) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md)

## 1. 호스트 세션 시작

```mermaid
sequenceDiagram
    participant H as 호스트
    participant S as 시그널링 서버
    participant W as WebRTCManager

    H->>S: WebSocket 연결<br/>/online-sequencer/signaling?clientId
    S-->>H: connected
    H->>S: POST /online-sequencer/rooms {hostId}<br/>(재등록이면 Bearer hostToken)
    S-->>H: roomCode, hostToken, expiresAt
    H->>S: WS register {role:host, hostToken}
    S-->>H: registered
    H->>W: WebRTCManager(호스트) 생성
    Note over H: 룸 코드·만료 시각 표시
    H->>S: POST /rooms/{code}/allow-join (Bearer) {duration:60}
    S-->>H: allowJoin true, allowJoinExpiresAt
    Note over S: 60초 뒤 새 참가 불가<br/>기존 연결은 유지
    S-->>H: room-expiring (30·5·1분 전)
    S-->>H: room-session-expired
    Note over H: 연결 종료, 화면 초기화
```

**단계**
1. Collaboration 드롭다운에서 "Host"를 누르면 `CollaborationManager.startHosting()`이 시작됩니다.
   - WebSocket이 없으면 먼저 연결합니다.
   - `POST /online-sequencer/rooms`로 방을 만듭니다. 같은 탭에 보관한 hostToken이 있으면 Bearer로 기존 방 재등록을 먼저 시도합니다.
   - 응답의 `hostToken`·`expiresAt`을 보관하고 WebSocket `register`(`data.hostToken`)로 호스트 등록을 마칩니다(5초 안에 `registered`가 없으면 실패).
2. 툴바에 룸 코드가 표시됩니다. 룸 코드를 누르면 참가자 목록, 만료 시각, 남은 시간이 보입니다.
3. "Allow 1min"을 누르면 `allow-join`(Bearer, 60초)을 호출하고 60초 카운트다운을 표시합니다. 다시 누르면 다시 60초가 열립니다.
4. 60초가 지나면 새 참가는 막히지만 기존 P2P 연결은 유지됩니다.
5. 만료 30·5·1분 전 서버의 `room-expiring`을 받으면 경고 토스트를 10초 표시합니다.
6. `room-session-expired`를 받으면 연결을 끊고 호스팅 화면을 닫은 뒤 "The room has expired. Start hosting again to continue."를 표시합니다.

**규칙**
- 호스팅 중에는 다시 "Host"를 할 수 없습니다(먼저 종료).
- 방 유지 시간은 서버가 정합니다(로그인 6시간, 비로그인 1시간). 재등록은 만료 시각을 연장하지 않습니다.
- 동시 활성 방은 신원당 하나이며, 생성 횟수 제한이 있습니다(409 `ACTIVE_ROOM_LIMIT`, 429 `RATE_LIMITED`).

## 2. 참가자 세션 참여

```mermaid
sequenceDiagram
    participant G as 참가자
    participant S as 시그널링 서버
    participant H as 호스트

    G->>S: WebSocket 연결
    G->>S: GET /online-sequencer/rooms/{code} (x-client-id)
    S-->>G: RoomInfo
    alt allowJoin = false
        Note over G: "Room is not accepting new participants"
    else allowJoin = true
        G->>S: WS join {role:participant}
        S-->>G: joined {hostId}
        S-->>H: participant-joined
        G->>S: WS signaling {type:offer, to:hostId, sdp}
        S-->>H: signaling {type:offer, from:guestId}
        H->>S: signaling answer
        S-->>G: signaling answer
        G->>S: signaling ice-candidate (양방향)
        Note over G,H: DataChannel 연결
        G->>H: state-request
        H-->>G: initial-state (프로젝트 전체)
        Note over G: 프로젝트 교체 (로컬 마스터 볼륨 유지)
    end
```

**단계**
1. Collaboration 드롭다운에서 "Join"을 누르고 4자리 룸 코드를 입력합니다. 현재 클라이언트는 조인 전에 작업 대체 경고를 띄우지 않습니다.
2. `GET /online-sequencer/rooms/{code}`로 방을 조회합니다. `allowJoin`이 false이면 "Room is not accepting new participants"를 표시합니다. 강퇴된 클라이언트는 403 `KICKED`를 받습니다.
3. WebSocket `join`을 보내고 `joined`로 호스트 ID를 받습니다(5초 제한).
4. 게스트가 offer를 만들어 `signaling`으로 보내고, 호스트가 answer를 돌려줍니다. ICE candidate도 `signaling`으로 주고받습니다.
5. DataChannel이 열리면 게스트가 `state-request`를 보내고 호스트가 `initial-state`로 응답합니다. 게스트는 호스트 상태로 프로젝트를 교체합니다(기존 작업 덮어쓰기). 마스터 볼륨과 트랙의 뮤트·솔로, [프로젝트 Todo](../app/80-project-todo.md#collaboration)는 `initial-state`에 넣지 않습니다. Todo는 세션의 첫 상태에서 빈 목록이 되고, 같은 세션에서 다시 받을 때는 게스트의 것을 유지합니다.
6. 이후 변경은 P2P `change`로 오갑니다(게스트 → 호스트 → 다른 게스트).

시그널링 메시지 형식: `{action:"signaling", roomCode, clientId, data:{type, to, sdp?, candidate?}}`. 수신 측에는 `data.to` 대신 `data.from`이 들어옵니다.

## 3. P2P 통신과 방 만료

- 연결 후 프로젝트 변경과 재생 상태(`transport`)는 DataChannel로 주고받습니다(Star 토폴로지, 모든 게스트는 호스트와만 연결).
- 시그널링 서버는 P2P 데이터를 중계하지 않습니다.
- 조인 허용이 끝나도 기존 연결과 작업은 계속됩니다.
- 방이 만료되면 서버가 방을 지우고 `room-session-expired`를 보냅니다. 클라이언트는 연결을 끊고 화면을 초기화합니다. 각자의 프로젝트는 로컬에 남습니다.

## 4. 룸 나가기

| 주체 | 동작 |
|---|---|
| 호스트 "Stop Hosting" | WebSocket `leave`(연결이 끊긴 상태면 REST `DELETE`) → 서버가 방을 삭제하고 게스트에게 `room-closed` → P2P 종료. 보관한 hostToken 삭제. 5초 뒤 다시 호스팅 가능 |
| 게스트 "Leave" | WebSocket `leave` → 서버가 `participant-left` 방송 → P2P 종료. 호스트와 다른 게스트는 계속 작업 |
| 게스트가 `room-closed` 수신 | 화면 초기화, "The host has ended the session" 표시 |
| 게스트가 `kicked` 수신 | 연결 종료, "You have been kicked from the session" 표시 (서버가 항상 보내지는 않음) |

**통신 예시**
```
게스트1 change
  ↓ (P2P)
호스트: 충돌 처리 후 적용
  ↓ (P2P)            ↓ (P2P)
게스트2에게 중계      게스트3에게 중계
```

---

## Guest Rejoin

참여에 실패하거나 방을 나간 게스트가 같은 화면에서 다시 참여하면 호스트의 최신 프로젝트와 후속 편집을 받아야 한다. 이전 연결의 편집은 새 세션에 적용하지 않는다.

- Input — 호스트와 첫 연결 협상에서 오류를 겪은 게스트
- Steps — 새로고침 없이 다시 참여하고 호스트가 트랙 이름을 변경한다.
- Result — 게스트에게 호스트의 곡이 표시되고 트랙 이름 변경도 반영된다.

[Design](../../design/collaboration/14-connection-flow.md#guest-rejoin) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#guest-rejoin)

## Guest Connection Replacement

같은 게스트가 새 offer를 보내면 호스트는 이전 피어 연결을 닫고 새 연결로 바꾼다. 이전 연결에서 늦게 발생한 실패·종료는 새 연결에 영향을 주지 않는다.

[Design](../../design/collaboration/14-connection-flow.md#guest-connection-replacement) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#guest-connection-replacement)

## Signaling Message Failures

처리할 수 없는 offer·answer는 기록하고 무시한다. 이전 시도의 answer는 새 연결에 적용하지 않는다.

[Design](../../design/collaboration/14-connection-flow.md#signaling-message-failures) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#signaling-message-failures)

## Peer Reconnect Attempts

게스트의 P2P 재연결은 1초·2초·4초 간격으로 최대 세 번 시도한다. offer 전송 실패나 15초 안에 연결되지 않는 offer도 한 번의 시도로 센다. 퇴장하면 예약한 시도를 모두 취소한다.

[Design](../../design/collaboration/14-connection-flow.md#peer-reconnect-attempts) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#peer-reconnect-attempts)

## Room Registration Errors

방 등록·참가 중 서버가 `error`를 보내면 시간 초과를 기다리지 않고 그 문구로 실패한다.

[Design](../../design/collaboration/14-connection-flow.md#room-registration-errors) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#room-registration-errors)

## Late Room Deletion

늦게 끝난 방 삭제는 그 사이에 시작한 호스팅의 룸 코드와 hostToken을 지우지 않는다.

[Design](../../design/collaboration/14-connection-flow.md#late-room-deletion) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#late-room-deletion)

## Snapshot Failure

게스트가 호스트 프로젝트를 적용하지 못하면 편집을 보내지 않는 상태를 유지하고 세 번까지 다시 요청한다. 계속 실패하면 다시 참가하라는 경고를 표시한다.

[Design](../../design/collaboration/14-connection-flow.md#snapshot-failure) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#snapshot-failure)

## Host Room Restore

재연결한 호스트의 방을 복원할 수 없으면 협업 세션을 끝내고 화면을 대기 상태로 바꾼다. 새 룸 코드를 받으면 화면에 새 코드를 표시한다.

방 복원이 409 또는 429로 거절되면 다음과 같이 처리한다.

- P2P로 연결된 게스트가 있으면 세션과 동기화를 유지한다. 룸 코드 자리에 "No code"를 표시하고, 새 참가자는 들어올 수 없으며 기존 참가자는 계속할 수 있다는 경고를 한 번 표시한다. 조인 허용은 비활성화하고 강퇴는 P2P 연결만 끊는다. Stop Hosting은 게스트에게 P2P로 종료를 알려 "The host has ended the session"이 표시되게 한다.
- 연결된 게스트가 없으면 세션을 끝내고 서버가 알려 준 이유를 표시한다.

네트워크 오류, 5xx, 시간 초과는 방이 남아 있을 수 있으므로 세션을 그대로 둔다. 이후 재연결에서 복원에 성공하면 코드를 다시 표시하거나 새 코드로 바꾼다. 룸 코드를 쓸 수 없는 동안 P2P 연결이 끊긴 게스트는 시그널링이 없어 다시 연결할 수 없다.

- Input — 게스트 한 명이 연결된 호스트, 방을 잊은 서버
- Steps — 호스트가 재연결해 방을 다시 만들지만 429로 거절된다.
- Result — 편집 동기화가 계속되고 코드 대신 "No code"와 경고가 표시된다.

[Design](../../design/collaboration/14-connection-flow.md#host-room-restore) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#host-room-restore)

## Guest Signaling Restore

조인 허용 시간이 지나 게스트가 시그널링에 다시 참가하지 못해도 P2P 연결과 세션은 유지하고, 오류를 반복해 기록하지 않는다.

[Design](../../design/collaboration/14-connection-flow.md#guest-signaling-restore) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#guest-signaling-restore)

## Desktop Socket Ownership

Electron에서 렌더러를 새로고침하거나 창을 닫으면 그 화면이 연 WebSocket을 연결 중인 것까지 닫는다. 닫힌 창에는 이벤트를 보내지 않는다.

[Design](../../design/collaboration/14-connection-flow.md#desktop-socket-ownership) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#desktop-socket-ownership)

## Desktop Socket Events

연결 직후 수신 함수를 등록하기 전에 도착한 메시지와 종료를 잃지 않는다. 전송 실패는 연결 오류로 알린다.

[Design](../../design/collaboration/14-connection-flow.md#desktop-socket-events) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#desktop-socket-events)

## Recovered Participant

일시적으로 끊겼다가 복구된 게스트는 호스트의 참가자 목록에 다시 표시한다.

[Design](../../design/collaboration/14-connection-flow.md#recovered-participant) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#recovered-participant)

## Host Ends Room

호스트가 방을 끝내면 게스트는 협업 연결을 모두 정리해 파일 열기와 다시 참가가 가능해진다.

[Design](../../design/collaboration/14-connection-flow.md#host-ends-room) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#host-ends-room)

## Host Link Recovery

게스트의 호스트 연결이 `disconnected`이면 5초 동안 자연 회복을 기다리고, 실패했거나 회복하지 않으면 위의 재시도를 시작한다. 재시도 중에는 세션을 유지하며 호스트를 "Connecting..."으로 표시하고 Leave는 모든 타이머를 취소한다. 재시도를 모두 쓰면 연결을 한 번 정리하고 "Host disconnected"를 표시하며, 이후 파일 열기와 새 참가가 가능하다. 재연결 중 편집은 대기열에 두었다가 새 채널에서 상태 요청보다 먼저 보내고, 이어서 호스트의 새 기준을 받는다. 호스트는 강퇴한 참가자의 offer를 받지 않는다.

[Design](../../design/collaboration/14-connection-flow.md#host-link-recovery) · [Tests](../../testing/test-cases/collaboration/14-connection-flow.md#host-link-recovery) · [Error handling](18-error-handling.md)
