# 배치 샘플 로딩

**Document Version**: 1.0  
**Software Version**: 0.1.0  
**Last Updated**: 2026-01-14

**카테고리**: 구현 수준 - 오디오 재생 최적화

---

## 개요

오디오 샘플 로딩 시 메인 스레드 블로킹을 방지하기 위해 배치 단위로 로딩하고, 지연 로딩과 중복 로딩 방지를 통해 성능을 최적화하는 기법입니다.

피아노와 드럼 이벤트만 프리페치 목록에 샘플 URL을 추가합니다. Bass, Pad, Lead는 오실레이터로 합성되므로 샘플을 다운로드하거나 디코딩하지 않습니다. [악기별 검증 시나리오](../../testing/test-cases/audio/50-instruments.md)를 참고하세요.

---

## 목표

- 오디오 샘플 로딩 시 메인 스레드 블로킹 방지
- 초기 로딩 시간 단축
- 일부 샘플 실패 시에도 계속 진행
- 필요한 샘플만 지연 로딩 (Lazy Loading)
- 중복 로딩 방지 (pending map 사용)
- 프로젝트 기반 프리페치 (Prefetch)

---

## 구현 위치

- `src/core/audio/AudioEngine.ts`: 샘플 로딩 및 프리페치 로직
- `src/core/audio/PlaybackController.ts`: 재생 시작 전 프리페치
- `src/utils/audioPreload.ts`: 프로젝트 기반 프리페치 유틸리티
- `src/store/actions/trackActions.ts`: 트랙 추가/악기 변경 시 프리페치
- `src/store/projectState.ts`는 [프로젝트 교체](../app/30-project-save-load-specification.md) 시 자동 프리페치를 실행하지 않는다.

---

## 알고리즘

### 배치 크기
6개씩 동시 로딩합니다.

### 비동기 처리
`Promise.allSettled`를 사용하여 일부 실패해도 계속 진행합니다.

### 배치 간 yield
`setTimeout(0)`을 사용하여 메인 스레드 블로킹을 방지합니다.

### 배치 로딩 구조 다이어그램

```mermaid
graph TB
    A[전체 샘플 목록] --> B[배치 분할<br/>6개씩]
    B --> C[배치 1<br/>6개 동시 로딩]
    C --> D[Promise.allSettled]
    D --> E[setTimeout 0<br/>메인 스레드 yield]
    E --> F[배치 2<br/>6개 동시 로딩]
    F --> G[Promise.allSettled]
    G --> H[setTimeout 0]
    H --> I[배치 3...]
    
    style C fill:#e1f5ff
    style F fill:#e1f5ff
    style I fill:#e1f5ff
    style E fill:#fff4e1
    style H fill:#fff4e1
```

---

## 코드 구조

```typescript
const batchSize = 6;
for (let i = 0; i < sampleUrls.length; i += batchSize) {
  const batch = sampleUrls.slice(i, i + batchSize);
  const results = await Promise.allSettled(batch.map(loadSample));
  
  if (i + batchSize < sampleUrls.length) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
```

---

## 동작 방식

### 배치 로딩 플로우

```mermaid
sequenceDiagram
    participant Engine as AudioEngine
    participant Batch as 배치 처리
    participant Network as 네트워크
    participant UI as 메인 스레드
    
    Engine->>Batch: 샘플 목록 전달
    Batch->>Batch: 6개씩 배치 분할
    
    loop 각 배치
        Batch->>Network: Promise.allSettled<br/>6개 동시 로딩
        Network-->>Batch: 결과 반환<br/>(성공/실패)
        Batch->>Batch: 결과 처리
        
        alt 마지막 배치가 아님
            Batch->>UI: setTimeout(0)<br/>제어권 반환
            UI->>UI: UI 업데이트 가능
            UI->>Batch: 다음 배치 계속
        end
    end
    
    Batch-->>Engine: 모든 배치 완료
```

### 1. 샘플 목록 배치 분할
전체 샘플 URL 목록을 6개씩 배치로 분할합니다.

### 2. 배치 단위 로딩
각 배치를 `Promise.allSettled`로 동시에 로딩합니다.
- 일부 샘플이 실패해도 나머지는 계속 진행
- 결과를 배열로 반환하여 성공/실패 여부 확인

### 3. 배치 간 yield
한 배치가 완료되면 `setTimeout(0)`으로 메인 스레드에 제어권을 반환합니다.
- UI 업데이트, 사용자 입력 처리 등이 가능
- 메인 스레드 블로킹 방지

### 4. 다음 배치 처리
모든 배치가 완료될 때까지 위 과정을 반복합니다.

---

## 지연 로딩 (Lazy Loading)

### 개요
필요한 샘플만 재생 시점에 로딩하여 초기 로딩 시간을 단축합니다.

### 동작 방식
- `scheduleNote()` 호출 시 샘플 버퍼 확인
- 버퍼가 없으면 `scheduleAfterSampleLoad()`가 `ensureSampleLoaded()`로 로딩한 뒤 같은 노트를 다시 예약
- 다시 예약하는 조건: 로딩이 노트 시작 시각(`audioStartTime`)보다 `LATE_SAMPLE_MARGIN_SECONDS`(5ms) 이상 먼저 끝났고, 그 사이 `stopAll()`(정지·시크·재예약)이 호출되지 않았을 것
- `stopAll()`은 `stopGeneration`을 올려 로딩을 기다리는 노트를 모두 무효화하므로, 정지 후에 소리가 나지 않음
- 스케줄 전체 재구성(`PlaybackController.resetSchedule`: 재생 시작·시크·뮤트/솔로·스냅샷 교체)은 `invalidatePendingSampleRetries()`로 같은 세대를 올림 (이미 울리는 음은 그대로)
- `seek()`는 첫 await 이전에 `stopAll()`을 호출하므로 대기 중에 이전 위치의 노트가 시작되지 않음
- 재생 중 새로 추가한 노트는 다음 스케줄 재구성(정지 후 재생, 시크, 뮤트/솔로 변경) 전까지 예약되지 않음 (알려진 제한, 보류)

### 미리듣기 요청 토큰
- `previewNote()`는 첫 await 전에 음높이별 요청 토큰을 기록하고, 준비·디코드 후마다 토큰과 컨텍스트를 다시 확인
- 키를 떼면(`stopPreview`), 같은 음의 새 요청, `stopAll()`, `dispose()`가 토큰을 무효화하므로 디코드가 늦게 끝나도 소리가 나지 않음
- 시작 시각을 이미 지난 노트는 버림 (늦게 울리는 대신 생략)

### 준비 실패 후 재시도
- `ensureReady()`는 SFZ 로딩 실패나 `AudioContext` 미지원으로 준비에 실패하면 캐시된 `readyPromise`를 비움
- 다음 재생·미리듣기에서 다시 준비를 시도하므로 일시적인 네트워크 오류 뒤에 새로고침이 필요 없음

### 중복 로딩 방지
- `pendingSamples` Map을 사용하여 로딩 중인 샘플 추적
- 동일한 샘플이 여러 번 요청되어도 한 번만 로딩
- 로딩 완료 후 `sampleBuffers`에 저장

## 프리페치 (Prefetch)

### 프로젝트 기반 프리페치
- `prefetchSamplesForProject()`: 프로젝트의 모든 트랙에서 사용되는 샘플을 미리 로딩
- 프로젝트 로드 시 자동으로 프리페치 실행
- 트랙 추가/악기 변경 시에도 프리페치 실행

### 재생 시작 전 프리페치
- `PlaybackController`는 재생 이벤트를 한 번 만들어 `prefetchSamplesForEvents()`에 전달한다. 로딩 중 프로젝트가 바뀌면 재생 예약 직전에 다시 만든다.
- 재생 중단을 방지하기 위해 필요한 샘플을 미리 준비

### 프리페치 흐름
```mermaid
sequenceDiagram
    participant Project as 프로젝트 로드
    participant Preload as audioPreload
    participant Engine as AudioEngine
    participant Playback as PlaybackController
    
    Project->>Preload: preloadPlaybackSamples(project)
    Preload->>Engine: prefetchSamplesForProject(project)
    Engine->>Engine: 프로젝트의 모든 샘플 URL 수집
    Engine->>Engine: 배치 단위로 로딩
    
    Note over Playback: 재생 시작 전
    Playback->>Engine: prefetchSamplesForEvents(events)
    Engine-->>Playback: 샘플 준비 완료
```

## 효과

### 성능 개선
- 초기 로딩 시간 단축 (병렬 로딩)
- 메인 스레드 응답성 유지
- 필요한 샘플만 로딩하여 네트워크 사용량 감소
- 중복 로딩 방지로 불필요한 네트워크 요청 제거

### 안정성
- 일부 샘플 실패 시에도 계속 진행
- 전체 로딩 실패 방지
- 재생 시작 전 프리페치로 재생 중단 방지

### 사용자 경험
- 로딩 중에도 UI가 반응함
- 진행 상황 표시 가능
- 재생 시작 시 즉시 재생 가능 (프리페치 덕분)

---

## 관련 문서

- [`src/core/audio/AudioEngine.ts`](../../../src/core/audio/AudioEngine.ts)

---

**Last Updated**: 2026-01-14

