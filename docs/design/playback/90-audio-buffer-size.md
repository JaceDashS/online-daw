# 조절 가능한 오디오 버퍼 사이즈

**Document Version**: 2.0  
**Software Version**: 0.1.0  
**Last Updated**: 2026-12-27

**카테고리**: 구현 수준 - 재생 클록·표시

---

## 개요

버퍼 사이즈는 `AudioContext`를 만들 때 전달하는 `latencyHint` 선호값이다. 모든 사용자가 [Audio Settings](../audio/80-audio-settings.md) 창에서 바꾸며 곡에 저장한다.

**주의**: 이 설정은 Web Audio의 실제 렌더링 버퍼 크기를 바꾸지 않는다. Web Audio는 고정 128-frame render quantum을 쓰며, 브라우저는 `latencyHint`를 따르지 않을 수 있다. 실제 지연은 `baseLatency`/`outputLatency`로 확인한다. 버퍼를 키워도 메인 스레드 렉으로 노트가 늦게 예약되는 문제는 해결되지 않으며, 이 문제는 [오디오 앵커](../../benchmarks/10-audio-playback-timing.md)로 해결했다.

---

## 설정값

- 지원 값: 64, 128, 256, 512, 1024, 2048
- 기본값: 2048 (끊기지 않는 소리를 빠른 반응보다 우선한다)
- 샘플 레이트 48000Hz, periods 2
- 계산: `latencyHintSeconds = (bufferSize / 48000) * 2`

| 버퍼 사이즈 | latencyHint |
|---|---|
| 64 | 2.7ms |
| 128 | 5.3ms |
| 256 | 10.7ms |
| 512 | 21.3ms |
| 1024 | 42.7ms |
| 2048 | 85.3ms |

작은 값은 빨리 반응하고 끊김이 생기기 쉽고, 큰 값은 반대다. 설정별 CPU 부하는 측정하지 않았다.

---

## 적용

- 값이 바뀌면 컨텍스트를 다시 만든다. 재생 중이면 다음에 멈출 때 적용한다.
- 재생 헤드 워커의 틱 간격은 이 값과 분리한 고정값 `PLAYBACK_CLOCK_INTERVAL_MS`(21ms)다. 큰 버퍼가 재생 헤드를 거칠게 만들지 않는다.
- 출력 지연만큼 재생 헤드를 늦추는 방법은 [Heard Position](../audio/80-audio-settings.md#heard-position)에 있다.

---

## 구현 위치

- `src/constants/ui.ts`: 지원 값, 기본값, 틱 간격
- `src/domain/projectSettings.ts`: 저장 값 읽기와 `latencyHint` 계산
- `src/components/AudioSettings/AudioSettingsDialog.tsx`: 설정 창
- `src/components/Inspector/DeveloperPanel.tsx`: 같은 값을 바꾸는 `LATENCY HINT`와 `ACTUAL` 표시
- `src/components/Toolbar/TransportControls.tsx`: 컨텍스트 재생성 시점
- `src/core/audio/AudioEngine.ts`: `latencyHint` 적용과 재생성

## Example

- Input: 저장 값이 없는 곡
- Steps: 곡을 열고 재생한다.
- Result: `latencyHint` 약 85.3ms로 컨텍스트를 만들고, 재생 헤드는 21ms마다 갱신된 워커 틱을 따른다.

---

## 관련 문서

- [Audio Settings](../audio/80-audio-settings.md)
- [워커 기반 재생 클록](30-worker-playback-clock.md)
- [오디오 재생 타이밍 분석](../../benchmarks/10-audio-playback-timing.md)
