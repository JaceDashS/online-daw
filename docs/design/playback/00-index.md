# 최적화 설계 문서
**Document Version**: 1.1  
**Software Version**: 0.1.0  
**Last Updated**: 2026-11-03
---
## 개요
이 문서는 Online DAW 프로젝트에서 사용된 성능 최적화 기법들을 카테고리별로 정리합니다.
각 최적화 기법은 아키텍처 수준과 구현 수준으로 구분되며, 목적에 따라 세부 카테고리로 분류됩니다.
---
## 최적화 수준 분류
```mermaid
graph LR
    A[최적화 기법] --> B[아키텍처 수준]
    A --> C[구현 수준]
    B --> B1[시스템 구조<br/>영향]
    B --> B2[모듈 경계<br/>설계]
    C --> C1[알고리즘<br/>최적화]
    C --> C2[파라미터<br/>튜닝]
    C --> C3[성능 개선<br/>기법]
    style A fill:#e1f5ff
    style B fill:#fff4e1
    style C fill:#e8f5e9
```
### 아키텍처 수준 (Architecture Level)
시스템 구조와 모듈 경계에 영향을 미치는 설계 결정
### 구현 수준 (Implementation Level)
구체적인 알고리즘, 파라미터 튜닝, 성능 개선 기법
---
## 문서 구조
폴더: `architecture-level/`(아키텍처 수준), `implementation-level/audio-playback/`(오디오 재생), `implementation-level/playback-clock/`(재생 클록·표시), `implementation-level/ui-rendering/`(UI 렌더링), `data-access/`(데이터 접근). 2026-11-03에 구현 수준 문서를 분류별 하위 폴더로 나눴습니다.
```mermaid
graph TB
    subgraph "아키텍처 수준"
        A1[렌더링 아키텍처]
        A2[리소스 관리]
        A1 --> A1a[rAF 기반<br/>재생헤드 업데이트]
        A1 --> A1b[워커 기반<br/>재생 클록]
        A2 --> A2a[리소스 생명주기<br/>관리]
    end
    subgraph "구현 수준"
        B1[오디오 재생]
        B4[재생 클록·표시]
        B2[UI 최적화]
        B3[데이터 접근]
        B1 --> B1a[Lookahead<br/>스케줄링]
        B1 --> B1d[음계 간섭<br/>방지]
        B1 --> B1e[배치 샘플<br/>로딩]
        B4 --> B4a[Drift 보정]
        B4 --> B4b[오디오 버퍼<br/>사이즈 BUF]
        B2 --> B2a[스크롤<br/>동기화]
        B2 --> B2c[타임라인 가시 범위<br/>렌더링]
        B2 --> B2b[React 렌더링<br/>최적화]
        B3 --> B3a[데이터<br/>인덱싱]
        B3 --> B3b[시간 변환<br/>캐싱]
    end
    style A1 fill:#ffebee
    style A2 fill:#ffebee
    style B1 fill:#f3e5f5
    style B4 fill:#f3e5f5
    style B2 fill:#f3e5f5
    style B3 fill:#f3e5f5
```
### 아키텍처 수준 최적화
#### 렌더링 아키텍처
- [rAF 기반 재생헤드 업데이트](10-raf-playback-head.md)
  - React 렌더 경로와 재생헤드 업데이트 분리
  - 메인 스레드 부하 감소 및 프레임 드랍 방지
- [워커 기반 재생 클록](30-worker-playback-clock.md)
  - 메인 스레드와 시간 생성 로직 분리
  - 독립적인 시간 틱 생성으로 메인 스레드 부하 감소
#### 리소스 관리
- [리소스 생명주기 관리](20-resource-lifecycle-management.md)
  - AudioEngine 및 Worker의 체계적인 생명주기 관리
  - 메모리 누수 방지 및 페이지 전환 시 안정성 확보
  - 환경별 로깅 제어 및 런타임 로깅 스위치
### 구현 수준 최적화
#### 오디오 재생 최적화
- [Lookahead 스케줄링](70-lookahead-scheduling.md)
  - `AudioContext.currentTime` 고정 앵커 기준으로 오디오 이벤트를 미리 예약
  - 예약 고갈 시 lookahead 자동 보정 (최대 2초)
- [같은 음계 간섭 방지](80-pitch-class-interference-prevention.md)
  - 같은 샘플 소스에서 파생된 오디오의 위상 간섭을 시간 오프셋으로 분산 (기본 0ms, 비활성화)
- [배치 샘플 로딩](60-batch-sample-loading.md)
  - 오디오 샘플 로딩 시 메인 스레드 블로킹 방지
#### 재생 클록·표시
- [Drift 보정 시스템](91-drift-correction.md)
  - 워커 틱과 UI 표시 시간 간의 오차를 부드럽게 보정 (오디오 예약에는 사용하지 않음)
- [조절 가능한 오디오 버퍼 사이즈 (BUF)](90-audio-buffer-size.md)
  - 재생 클록 tick 간격과 `AudioContext` `latencyHint` 선호값 설정 (실제 렌더링 버퍼 크기 아님)
#### UI 최적화
- [MIDI 에디터 스크롤 동기화](92-scroll-synchronization.md)
  - 레인 영역과 벨로시티 영역의 가로 스크롤을 즉시 동기화
- [타임라인 가시 범위 렌더링](93-timeline-visible-range-rendering.md)
  - 화면에 보이는 범위와 오버스캔 범위의 파트·노트·마디 마커만 렌더링
- [React 컴포넌트 렌더링 최적화](40-indexing.md#ui-컴포넌트-최적화)
  - 인덱스 함수를 활용한 데이터 접근 최적화
  - useMemo 의존성 최적화로 불필요한 재계산 방지
#### 데이터 접근 최적화
- [데이터 인덱싱](40-indexing.md)
  - Map 기반 인덱스를 사용한 O(1) 조회 성능
  - UI 컴포넌트에서 인덱스 함수 활용으로 렌더링 성능 개선
- [시간 변환 캐싱](50-timing-cache.md)
  - 컴파일한 템포맵을 재사용하는 시간 변환
---
## 최적화 효과 요약
### 성능 개선
- 재생 중 리렌더 빈도 대폭 감소
- 프레임 드랍/멈춤 현상 완화
- CPU 사용량 감소 (워커 분리)
- 메인 스레드 응답성 향상
- 데이터 조회 성능 O(n) → O(1)
- 컴파일한 템포맵 재사용으로 시간 변환 비용 감소
- UI 컴포넌트 렌더링 시 데이터 접근 시간 단축
- 불필요한 재렌더링 감소 (useMemo 의존성 최적화)
### 리소스 관리
- 메모리 누수 방지 (AudioEngine 및 Worker 정리)
- 페이지 전환 시 안정적인 리소스 해제
- 환경별 로깅 제어 (프로덕션에서 자동 비활성화)
### 사용자 경험 개선
- 부드러운 재생헤드 움직임
- 대형 프로젝트에서도 안정적인 재생
- MIDI 에디터에서 레인 영역과 벨로시티 영역의 완벽한 스크롤 동기화
- 빠른 데이터 조회 응답 시간
- 이벤트 디스플레이, 타임라인 뷰, 인스펙터 등에서 즉시 데이터 접근
- 페이지 전환 시 안정적인 동작 (리소스 누수 없음)
- 프로덕션 환경에서 최적화된 성능 (로깅 오버헤드 제거)
---
## 관련 문서
### 아키텍처 문서
- [`docs/architecture/30-playback-architecture.md`](15-playback-architecture.md) - 아키텍처 문서 개요
- [`오디오 재생 타이밍 분석`](../../benchmarks/10-audio-playback-timing.md) - 오디오 앵커 도입 배경과 재생 타이밍 개선 결과
---
## 향후 개선 아이디어
### 아키텍처 수준
- MIDI 클립 레이아웃 계산을 Web Worker로 이동
### 구현 수준
- 드리프트 보정 알고리즘 파라미터 자동 튜닝
- 샘플 로딩 우선순위 큐
- LRU 캐시 도입으로 캐시 크기 제한
---
**Last Updated**: 2026-11-03

- [Raf Playback Head](10-raf-playback-head.md) — Reference for this topic
- [Resource Lifecycle Management](20-resource-lifecycle-management.md) — Reference for this topic
- [Worker Playback Clock](30-worker-playback-clock.md) — Reference for this topic
- [Indexing](40-indexing.md) — Reference for this topic
- [Timing Cache](50-timing-cache.md) — Reference for this topic
- [Batch Sample Loading](60-batch-sample-loading.md) — Reference for this topic
- [Lookahead Scheduling](70-lookahead-scheduling.md) — Reference for this topic
- [Pitch Class Interference Prevention](80-pitch-class-interference-prevention.md) — Reference for this topic
- [Audio Buffer Size](90-audio-buffer-size.md) — Reference for this topic
- [Drift Correction](91-drift-correction.md) — Reference for this topic
- [Scroll Synchronization](92-scroll-synchronization.md) — Reference for this topic
- [Timeline Visible Range Rendering](93-timeline-visible-range-rendering.md) — Reference for this topic
