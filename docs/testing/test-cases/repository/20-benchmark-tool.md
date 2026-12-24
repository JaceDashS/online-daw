# Benchmark Tool Scenarios

- Procedure: [Running Benchmarks](../../../guides/40-running-benchmarks.md).

## Deterministic Projects

- Input: 같은 트랙 수, 노트 수, 시드.
- Steps: 벤치 프로젝트를 두 번 만든다.
- Result: 두 프로젝트가 같고, 노트 수는 전체 합이며 모든 노트가 파트 안에서 끝난다.
- Test: `scripts/unit-tests/benchmark-tests.ts` → "the same options always build the same project"

## Injected Delay Appears

- Input: 재생 중 200ms와 1500ms 메인 스레드 정지.
- Steps: `npm run bench -- selfcheck`.
- Result: 200ms는 긴 작업·프레임 간격·건너뛴 프레임에, 1500ms는 추가로 늦은 음원·지연 시간·빠진 노트에 나타난다. 하나라도 없으면 종료 코드 1.
- Test: `npm run bench -- selfcheck` (CI에서는 실행하지 않는다)

## Real Hidden State

- Input: 재생 중인 창.
- Steps: Playwright를 떼고 CDP로 창을 최소화한 뒤 되돌린다.
- Result: 최소화 중 `document.visibilityState`가 `hidden`이고 프레임이 없으며, 복귀 후 `visible`이 된다.
- Test: `npm run bench -- background` → `hiddenStateConfirmed`, `visibleStateRestored`

## Connection Actually Cut

- Input: 협업 재생 중인 게스트.
- Steps: 게스트의 시그널링 소켓과 호스트의 데이터 채널을 닫는다.
- Result: 게스트가 새 소켓(`guest.sockets`가 2)과 새 채널로 다시 연결하고, 그 뒤 호스트의 트랙 이름 변경이 게스트에 보인다.
- Test: `npm run bench -- reconnect` → `editSyncedAfterReconnect`

## Aborted Session Keeps Samples

- Input: 실행 중 중단된 장시간 실행.
- Steps: `samples.jsonl`을 연다.
- Result: 중단 전까지의 표본이 줄마다 완결된 JSON으로 남아 있다.

## Session Counts A Resume Failure

- Input: 일시정지와 재생을 되풀이하는 장시간 실행.
- Steps: 일시정지하고 0.5초 뒤 위치를 읽은 다음 Play를 누르고 1.5초 뒤 위치를 다시 읽는다.
- Result: 위치가 같으면 `resumeFailures`가 늘고 실행은 실패(종료 코드 1)가 되며, 처음부터 다시 재생해 측정을 이어 간다.
- Test: `npm run bench -- session` → `pauses`, `resumeFailures`
