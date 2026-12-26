# 프로토콜 정의

**Document Version**: 1.1  
**Software Version**: 0.1.0  
**Last Updated**: 2026-11-03

---

## 시그널링 메시지 타입

### 1. 룸 등록 (호스트 → 서버)

```typescript
// POST /online-sequencer/rooms  (재등록은 Authorization: Bearer {hostToken})
interface RegisterRoomRequest {
  hostId: string;          // 호스트 고유 ID (UUID, 클라이언트 생성)
}

interface RegisterRoomResponse {
  success: true;
  roomCode: string;        // 서버가 생성한 4자리 문자열 (0000-9999)
  hostId: string;
  hostToken: string | null; // 새 방에서만 원문, 재등록이면 null
  expiresAt: number;       // 방 만료 시각 (epoch ms, 로그인 6시간·비로그인 1시간)
  allowJoin: boolean;      // 초기값 false
  createdAt: number;
}
```

**참고:** 룸 코드는 서버에서 생성하여 반환합니다. 클라이언트는 룸 코드를 생성하지 않습니다. 오류 형식과 코드는 [서버 API](13-server-api.md#http-에러)를 따릅니다.

### 2. 룸 조회 (참가자 → 서버)

```typescript
// GET /online-sequencer/rooms/{roomCode}  (선택 헤더 x-client-id)
interface RoomInfo {
  success: true;
  roomCode: string;
  hostId: string;
  status: 'active' | 'expired';
  allowJoin: boolean;
  allowJoinExpiresAt: number | null;
  participantCount: number;
  maxParticipants: number;  // 4
  createdAt: number;
  expiresAt: number;        // 방 만료 시각 (epoch ms)
}
```

### 3. WebRTC 시그널링 메시지

```typescript
interface SignalingMessage {
  type: 'offer' | 'answer' | 'ice-candidate';
  from: string;            // 발신자 ID
  to: string;              // 수신자 ID (호스트 또는 참가자)
  roomCode: string;
  data: {
    // WebRTC offer/answer
    sdp?: RTCSessionDescriptionInit;
    // ICE candidate
    candidate?: RTCIceCandidateInit;
  };
  timestamp: number;
}
```

### 4. P2P 데이터 메시지 (WebRTC DataChannel)

```typescript
interface P2PMessage {
  id: string; // 발신 시 생성되고 중계 과정에서 유지되는 메시지 고유 ID
  type: 'initial-state' | 'state-request' | 'change' | 'transport' | 'ping' | 'pong' | 'error' | 'session-end' | 'presence' | 'presence-roster';
  from: string;
  to?: string;
  timestamp: number;
  data?: any;
}

// 초기 상태 (호스트 → 게스트)
interface InitialStateMessage extends P2PMessage {
  type: 'initial-state';
  data: {
    projectState: ProjectState; // 프로젝트 전체 상태
    isInitial: boolean;
  };
}

// 초기 상태 요청 (게스트 → 호스트)
interface StateRequestMessage extends P2PMessage {
  type: 'state-request';
}

// 변경사항 전파
interface ChangeMessage extends P2PMessage {
  type: 'change';
  data: {
    change: RemoteChange;
  };
}

interface RemoteChange {
  type:
    | 'channel-volume'
    | 'channel-pan'
    | 'channel-effect'
    | 'master-pan'
    | 'master-effect'
    | 'midi-part'
    | 'midi-note'
    | 'time-signature'
    | 'bpm';
  trackId?: string;
  partId?: string;
  noteId?: string;
  value: any;
  timestamp: number;
  clientId: string;
}

// 세션 종료 (호스트 → 게스트). 서버에 방이 없어 room-closed를 보낼 수 없을 때만 사용
interface SessionEndMessage extends P2PMessage {
  type: 'session-end';
}

// 재생 동기화
interface TransportMessage extends P2PMessage {
  type: 'transport';
  data: {
    action: 'play' | 'pause' | 'stop' | 'seek';
    time: number; // seconds
  };
}
```

**참고:**
- 게스트는 DataChannel이 열리면 `state-request`를 보내고, 호스트가 `initial-state`로 응답합니다.
- 타이밍 동기화는 tempo/time signature 맵 전체가 아니라 tick 0의 첫 이벤트만 반영됩니다.
- 마스터 동기화는 pan/effect만 적용되며, master volume은 프로토콜에서 제외되어 각 클라이언트에 로컬로 유지됩니다.

---
`midi-part/trimStart` carries `newStartTick` and `newDurationTicks`. Unlike a move, it keeps current note and controller positions fixed in absolute project ticks, including on history replay.
MIDI mutations are sequential operations: both roles send every edit immediately over an ordered, reliable data channel. Mixer values are absolute states with per-target leading and trailing delivery (100 ms); disconnect cancels pending timer callbacks.
Received mixer deltas emit only the corresponding track/master property notification. Applying a delta neither reloads the project nor emits unrelated meter/tempo changes; master volume and locator positions remain local.
### Live track changes (protocol version 2)

Sync envelopes advertise `protocolVersion: 2`; an absent version denotes v1. `track-add` carries shared ID, name, instrument, fader, pan and effects; `track-remove` identifies the track. `channel-name` and `channel-instrument` carry string values. Mute, solo, solo-derived flags and master volume are local even on snapshot install. The host acknowledges structural changes with canonical `trackOrder`; accepted peer additions may exceed the local ten-track creation limit after simultaneous edits. New clients warn on legacy peers and ignore unknown future change types with a warning; already deployed v1 clients do not implement live track changes. `track-add` also carries the optional `midiProgram` and `midiMix`, `channel-instrument` carries `midiProgram` when an undo restores it, and part messages carry `pitchBends`; clients that do not know these fields ignore them ([MIDI channel events](../app/20-midi-standard-compliance.md)).

A guest may add `trackOrder` (track IDs) to a `track-add` whose track is not last, as when undo restores a deleted track. The host only uses it to place the added track after the nearest preceding listed ID that still exists, otherwise first. It never reorders other tracks, and appends when the field is missing, malformed or does not contain the added ID.

### Compound notes in protocol version 3

Split, merge and note history emit one ordered splice batch. Each splice describes its base length, neighboring notes, index, removed notes and inserted notes. Receivers verify each intermediate state on a scratch copy before publishing. A rejected batch is never relayed. The guest requests a scoped part repair or the host sends it to the optimistic origin. Older peers receive a capability warning.

### Framed transfer and bootstrap

The guest advertises its protocol in a state request on each connection. The host replies once per request and places the snapshot before subsequent changes. Version 3 can split UTF-8 JSON bytes into ordered base64 frames sized for the negotiated SCTP maximum including headers. An absent or zero maximum uses 64 KiB. Reassembly allows one transfer per channel, up to 64 MiB and 65,536 frames, with a 30-second timeout. The receiver requests a fresh baseline if assembly fails. Oversized legacy transfers produce an update notice.

Mixer changes retain the winning write per property. Larger timestamps win, then lexicographically larger client IDs on a tie. Accepting a remote winner cancels an older trailing send on that property. Host corrections receive a fresh envelope identity.

When a clip add arrives before its track, retain that clip’s subsequent operations in delivery order. Removing the pending clip cancels its queue. Removing its track discards pending children. After 1,024 waiting operations use an authoritative baseline to reconcile.

## Presence Messages

[Room help](30-room-help.md) uses two message types that are separate from project changes and do not change the protocol version.

```typescript
// 게스트 → 호스트: 자기 상태 전체
interface PresenceMessage extends P2PMessage {
  type: 'presence';
  data: { name: string; trackId: string | null; partId: string | null };
}

// 호스트 → 게스트: 호스트를 포함한 전체 명단 (최대 4명)
interface PresenceRosterMessage extends P2PMessage {
  type: 'presence-roster';
  data: {
    peers: { id: string; name: string; number: 0 | 1 | 2 | 3; trackId: string | null; partId: string | null; away: boolean }[];
  };
}
```

- A guest sends `presence` after each `initial-state` and on change. The host sends `presence-roster` on a join, a leave and a change. Each side sends at most one message per 300 ms.
- A receiver trims names to 24 characters and ignores malformed entries. A guest accepts the roster only from the host.
- Older clients ignore unknown message types, so no capability check is needed. These messages are queued behind framed transfers like every other message and never interrupt one.

## Audio Tracks And Clips

프로토콜 버전은 3 그대로이다. 이전 클라이언트가 모르는 변경 타입은 경고 후 무시하고 모르는 필드는 읽지 않기 때문이다.

- `track-add`와 초기 상태의 오디오 트랙은 `kind: 'audio'`를 가진다. 악기 트랙의 메시지는 이전과 같다.
- `audio-clip`은 `clipId`, `trackId`, `value: { action: 'add' | 'update' | 'remove', clip?, sound? }`를 싣는다. `clip`은 조각 전체이고 `sound`는 소리 목록 항목(메타데이터)이다.
- 조각 변경은 파트처럼 순서대로 모두 보낸다. 트랙보다 먼저 온 조각은 트랙이 올 때까지 기다리고, 지운 조각이나 지운 트랙의 조각은 늦게 온 수정으로 되살아나지 않는다.
- 소리 데이터는 보내지 않는다. 받는 쪽은 `Sound not received`로 보이고 조용하다.

이전 클라이언트와 섞인 방:

- 이전 게스트와 이전 호스트 모두 `audio-clip`을 경고 후 무시하며 연결은 유지한다.
- 이전 클라이언트에는 오디오 트랙이 `instrument`가 `audio`인 빈 악기 트랙으로 보이고 조각은 없다.
- 이전 호스트는 트랙의 `kind`와 조각을 보관하지 않는다. 그 방에 새로 들어오는 참가자는 오디오 트랙을 악기 트랙으로 받는다.

- Input: 새 호스트와 새 게스트
- Steps: 게스트가 오디오 트랙에서 조각을 옮긴다.
- Result: 호스트의 같은 조각이 옮겨지고 다른 참가자에게 전달된다.
