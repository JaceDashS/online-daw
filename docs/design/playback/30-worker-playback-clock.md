# 워커 기반 재생 클록

**Document Version**: 1.0  
**Software Version**: 0.1.0  
**Last Updated**: 2026-11-03

**카테고리**: 아키텍처 수준 - 렌더링 아키텍처

---

## 개요

메인 스레드와 시간 생성 로직을 분리하여 독립적인 시간 틱을 생성하고, 메인 스레드 부하를 감소시키는 최적화 기법입니다.

---

## 설계 목표

- 메인 스레드와 시간 생성 로직 분리
- 독립적인 시간 틱 생성으로 메인 스레드 부하 감소
- 버퍼 사이즈(BUF) 설정에 따른 UI 틱 간격 조절

---

## 적용 범위와 한계

- Worker 클록은 **UI 표시용 재생 시간**만 생성합니다. 오디오 노트·메트로놈 예약은 `PlaybackController`가 `AudioContext.currentTime` 기반 고정 앵커로 계산하며, Worker 틱을 사용하지 않습니다.
- Web Worker는 Web Audio 렌더링 스레드를 대신하지 않습니다. 메인 스레드가 멈추면 Worker 틱의 전달(`postMessage` 수신)도 늦어질 수 있습니다.
- 상세 근거는 [오디오 재생 타이밍 분석](../../benchmarks/10-audio-playback-timing.md)을 참고하십시오.

---

## 구현 위치

- `src/workers/playbackClock.worker.ts`: 워커 내부 시간 생성 로직
- `src/utils/playbackClock.ts`: 워커 래퍼 및 메인 스레드 통신
- `src/utils/sharedClock.ts`: 메인 스레드와 워커가 주고받는 시각의 변환
- `src/utils/playbackTimeStore.ts`: 틱의 측정 시각에서 표시 위치를 예측
- `src/components/Toolbar/TransportControls.tsx`: 버퍼 사이즈 기반 interval 계산
- `src/constants/ui.ts`: `AUDIO_BUFFER_CONSTANTS` 정의

---

## 아키텍처 특징

### 스레드 분리

```mermaid
graph LR
    A[메인 스레드] -->|워커 생성| B[Web Worker<br/>playbackClock.worker.ts]
    B -->|독립 실행| C[setInterval<br/>시간 틱 생성]
    C -->|postMessage| D[메인 스레드로<br/>타임 틱 전달]
    D -->|구독자 호출| E[playbackTimeStore]
    
    style A fill:#e1f5ff
    style B fill:#c8e6c9
    style C fill:#fff9c4
    style D fill:#ffebee
    style E fill:#f3e5f5
```

Web Worker에서 독립적으로 시간 틱을 생성하여 메인 스레드의 CPU 사용량을 감소시킵니다.

### 모듈 경계

```mermaid
graph TB
    A[메인 스레드] --> B[playbackClock.ts<br/>워커 래퍼]
    B -->|통신| C[playbackClock.worker.ts<br/>독립 모듈]
    C -->|타임 틱 생성| C
    C -->|postMessage| B
    B -->|구독자 호출| D[playbackTimeStore]
    
    style A fill:#e1f5ff
    style B fill:#c8e6c9
    style C fill:#fff9c4
    style D fill:#f3e5f5
```

`playbackClock.worker.ts`가 독립적인 시간 생성 모듈로 동작합니다.

### 버퍼 사이즈 연동
버퍼 사이즈(BUF)에 따라 UI 틱 간격을 조절합니다. 기본 간격은 33ms이며, 메인 스레드가 계산한 `intervalMs`로 덮어씁니다.

### 명령

| 명령 | 동작 |
|---|---|
| `start { time, delayMs, loop, sentAt }` | `sentAt + delayMs`부터 `time`에서 진행. 그 전에는 진행하지 않고, `delayMs`가 음수면 지난 만큼 진행한 상태 |
| `pause { time }` | 틱 중지, 시간을 메인 스레드가 일시정지한 `time`으로 설정 |
| `stop { time? }` | 틱 중지, 시간을 `time`(기본 0)으로 설정 |
| `seek { time, delayMs, sentAt }` | 시간 이동. 재생 중이면 `sentAt + delayMs`부터 진행 |
| `setInterval { intervalMs }` | 틱 간격 변경(최소 1ms). 재생 중이면 타이머 재시작 |

### 공유 시각과 명령 번호

- 메인 스레드와 워커는 `performance.now()`의 원점(`performance.timeOrigin`)이 서로 다릅니다. 그래서 명령의 `sentAt`과 틱의 `measuredAt`은 `timeOrigin + performance.now()`로 주고받고, 받는 쪽이 자기 원점으로 바꿉니다.
- 틱은 `{ time, measuredAt, commandId }`입니다. `measuredAt`은 `time`이 성립하는 시각이며, 시작 지연 중에는 시작 시각(미래)입니다.
- `setInterval`을 뺀 명령에는 번호(`commandId`)가 붙습니다. 래퍼는 마지막 명령의 번호가 아닌 틱을 버립니다. 늦게 시작한 워커가 이전 명령의 위치를 뒤늦게 알려도 표시 위치가 움직이지 않습니다.
- 래퍼는 `start`와 `seek`를 보낼 때 구독자에게 같은 기준(`time`, `sentAt + delayMs`)을 바로 알립니다. 워커가 아직 시작하지 않았어도 표시 위치가 오디오 앵커를 따릅니다.

표시 위치만 보면 이 기준과 rAF 예측으로 충분해서 워커 틱 없이도 계산할 수 있습니다. 워커는 그대로 두었습니다.

### 오디오와의 시작 동기화
재생 시작과 seek 시 `TransportControls`는 오디오 앵커까지 남은 시간(`getAnchorStartDelaySeconds`, 기본 lead 75ms)을 `delayMs`로 전달합니다. 앵커를 만든 뒤 메인 스레드가 지체되면 음수가 되어, 화면 클럭이 지난 만큼을 따라잡습니다. 이로써 UI 재생헤드가 첫 음보다 먼저 진행하지 않습니다. 재생 중의 seek도 `start` 명령으로 클럭을 다시 맞춥니다. 재생 준비 중에 seek하면 클럭이 아직 서 있기 때문입니다. 클럭이 멈춰 있는 동안 도착한 틱은 `playbackTimeStore`가 무시합니다([Transport Position](../audio/40-playback-lifecycle.md#transport-position)).

---

## Late Worker Scenario

- Input: 0초에서 Play. 워커가 `start` 명령을 800ms 늦게 처리합니다. 오디오 lead는 75ms입니다.
- Steps: 래퍼가 `(0, sentAt + 75ms)`를 저장소에 알립니다. rAF는 `max(0, 지금 - 기준 시각)`만큼 진행합니다. 늦게 온 틱은 `sentAt`부터 센 위치와 그 측정 시각을 담습니다.
- Result: 800ms 시점에 약 0.72초를 보여 주며, 워커의 첫 틱 뒤에도 뒤로 가지 않습니다.
- 전체 항목: [Playback Lifecycle Scenarios](../../testing/test-cases/audio/40-playback-lifecycle.md#clock-worker-starts-late)

---

## 동작 방식

```mermaid
sequenceDiagram
    participant Main as 메인 스레드
    participant Wrapper as playbackClock.ts<br/>(래퍼)
    participant Worker as Web Worker<br/>(playbackClock.worker.ts)
    
    Main->>Wrapper: 워커 초기화 요청
    Wrapper->>Worker: Worker 생성
    Main->>Wrapper: 버퍼 사이즈 설정
    Note over Main: 틱 간격 계산<br/>intervalMs = round((bufferSize / 48000) * 2 * 1000)
    Main->>Wrapper: setInterval(intervalMs) 명령
    Wrapper->>Worker: setInterval 명령 전달<br/>(intervalMs만 전달)
    
    loop 재생 중
        Worker->>Worker: setInterval으로<br/>시간 틱 생성
        Worker->>Wrapper: postMessage(타임 틱)
        Wrapper->>Main: 구독자 호출
    end
    
    Main->>Wrapper: 워커 종료 요청
    Wrapper->>Worker: terminate()
```

### 1. 워커 초기화
메인 스레드에서 워커를 생성하고 메시지 수신 리스너를 등록합니다.

### 2. 시간 틱 생성
워커 내부에서 `setInterval`을 사용하여 설정된 간격으로 시간 틱을 생성합니다.

### 3. 틱 간격 계산

```mermaid
graph LR
    A[버퍼 사이즈<br/>64-2048] --> B[메인 스레드<br/>계산]
    C[샘플 레이트<br/>48000 Hz] --> B
    D[주기 수<br/>2] --> B
    B --> E[intervalMs =<br/>round((bufferSize / 48000) * 2 * 1000)]
    E --> F[setInterval 명령<br/>intervalMs 전달]
    F --> G[워커<br/>setInterval 적용]
    
    style A fill:#e1f5ff
    style B fill:#c8e6c9
    style E fill:#fff9c4
    style F fill:#ffebee
    style G fill:#f3e5f5
```

틱 간격 계산은 메인 스레드에서 수행되며, 계산된 `intervalMs`만 워커로 전달됩니다:

**메인 스레드 (TransportControls.tsx)**:
```typescript
const intervalMs = Math.round(
  (bufferSize / AUDIO_BUFFER_CONSTANTS.SAMPLE_RATE) * 
  AUDIO_BUFFER_CONSTANTS.PERIODS * 1000
);
setPlaybackClockInterval(intervalMs);
```

**워커 (playbackClock.worker.ts)**:
워커는 메인 스레드로부터 받은 `intervalMs`를 그대로 사용하여 `setInterval`을 설정합니다.

- `bufferSize`: 오디오 버퍼 크기 (64, 128, 256, 512, 1024, 2048)
- `SAMPLE_RATE`: 샘플 레이트 (48000 Hz, `AUDIO_BUFFER_CONSTANTS`에서 정의)
- `PERIODS`: 주기 수 (2, `AUDIO_BUFFER_CONSTANTS`에서 정의)

### 4. 메인 스레드로 전달
`postMessage`를 통해 시간 틱을 메인 스레드로 전달합니다.

---

## 효과

### 성능 개선
- 메인 스레드 CPU 사용량 감소
- 시간 생성 로직의 독립성 확보
- 버퍼 사이즈 조절에 따른 UI 틱 간격 조절

### 사용자 경험
- 메인 스레드가 다른 작업(UI 업데이트 등)에 집중 가능
- 안정적인 시간 틱 생성

---

## 관련 문서

- [`rAF 기반 재생헤드 업데이트`](10-raf-playback-head.md)
- [`조절 가능한 오디오 버퍼 사이즈`](90-audio-buffer-size.md)
- [`Drift 보정 시스템`](91-drift-correction.md)
- [`Lookahead 스케줄링`](70-lookahead-scheduling.md)

---

**Last Updated**: 2026-11-03

