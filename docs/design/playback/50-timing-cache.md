# Timing Conversion Cache

**Document Version**: 2.0  
**Software Version**: 0.1.0  
**Last Updated**: 2026-12-24

**카테고리**: 구현 수준 - 데이터 접근 최적화

## Behavior

`src/domain/timing/timingCache.ts`는 컴파일한 템포맵 하나만 보관합니다. 변환 결과는 보관하지 않습니다.

- 마디 ↔ tick 변환은 곱셈과 나눗셈이므로 바로 계산합니다.
- 초 ↔ tick 변환은 컴파일한 템포맵(구간별 누적 시간 + 이진 탐색)을 씁니다.
- 템포맵 배열은 제자리에서 수정되므로, 재사용 여부는 PPQN과 각 이벤트의 tick·MPQN 값을 비교해 정합니다.
- 결과는 `timingConversions`의 `ticksToSeconds`·`secondsToTicks`와 비트 단위로 같습니다(음수 입력 포함).

## Code Paths

- 입력: tick 또는 초, 길이, 템포맵, PPQN
- 출력: 초 또는 tick 범위
- `src/domain/timing/timingConversions.ts` → `compileTempoMap()`의 `rangeToSeconds`, `secondsRangeToTicks`
- `src/domain/timing/timingCache.ts` → `getCompiledTempoMap()`, `getCached*()`
- `src/utils/midiTickUtils.ts`의 `*Pure` 함수가 호출합니다.
- `clearTimingCache()`는 컴파일 결과를 버립니다. 값 비교를 하므로 정확성에는 필수가 아닙니다.

## Scenario

- Input: 템포 이벤트 500개, PPQN 480, 파트 위치를 초로 변환
- Steps: 템포 값 500쌍을 비교 → 컴파일 결과 재사용 → 시작 구간 이진 탐색 → 걸친 구간만 합산
- Result: 호출당 약 1µs

## Measurement

템포 이벤트 500개, 호출당 µs (tsx, 2026-12-24).

| 변환 | 결과 캐시 (이전) | 컴파일 템포맵 (현재) |
| --- | --- | --- |
| ticks → seconds, 캐시 적중 | 58 | 1.5 |
| ticks → seconds, 캐시 미적중 | 99 | 2.0 |
| seconds → ticks, 캐시 미적중 | 88 | 0.9 |
| tick → 마디 | 0.54 | 0.02 |

이전 비용의 대부분은 호출마다 템포맵 전체를 문자열 키로 만드는 데 들었습니다.

## Tempo Change Events

`updateBpm`은 파트 수와 관계없이 `bpm` 이벤트 하나만 발행한다. tick 데이터는 바뀌지 않으며 구독자는 이 이벤트로 초 단위 값을 다시 계산한다.

- Input: 클립 200개가 있는 프로젝트
- Steps: BPM을 90으로 바꾼다.
- Result: 프로젝트 이벤트는 201개가 아니라 `bpm` 하나다.
- Test: [Store tests](../../../scripts/store-tests/index.ts) — projectActions: updateBpm sends one event however many clips exist

## Related Documents

- [`데이터 인덱싱`](40-indexing.md)
- [`재생 아키텍처`](15-playback-architecture.md)
