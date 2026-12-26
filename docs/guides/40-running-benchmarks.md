# Running Benchmarks

성능과 장시간 실행을 같은 조건으로 반복해서 재는 도구다. 제품 코드는 바꾸지 않고 바깥에서 관찰한다. 코드는 `scripts/benchmarks/`, 검증 시나리오는 [Benchmark Tool Scenarios](../testing/test-cases/repository/20-benchmark-tool.md)에 있다. 첫 측정값은 [Performance Baseline](../benchmarks/30-performance-baseline.md)에 있다.

## Usage

```bash
npm ci
npm run test:e2e:install          # Chromium을 처음 쓸 때 한 번
npm run bench -- <scenario>
npm run bench -- --help
```

| Scenario | 내용 | 대략 걸리는 시간 (반복 3회) |
|---|---|---|
| `selfcheck` | 200ms와 1500ms 메인 스레드 정지를 넣고 수치에 나타나는지 판정 | 30초 |
| `load --tracks N --notes M` | 한 크기의 로딩·재생·메모리 | 1분 |
| `matrix` | 트랙 10/50/100 × 노트 1천/1만/10만의 9조합 | 9분 |
| `meters` | 미터 켬, 미터 끔, 믹서 숨김 (기본 50트랙·1만 노트) | 3분 |
| `background` | 재생 중 창을 최소화했다가 복귀 | 1분 30초 |
| `reconnect` | 협업 재생 중 게스트 연결을 끊고 회복 | 1분 30초 |
| `session --duration 3h` | 장시간 재생과 주기적 편집 | 지정한 시간 + 약 1분 |

시간은 빌드(약 10초)를 뺀 값이다. `--skip-build`는 직전 빌드를 다시 쓰므로, 제품 코드를 바꾼 뒤에는 쓰지 않는다.

측정 중에는 브라우저 창이 열린다. 다른 빌드나 시험이 같은 기기에서 돌면 수치가 흔들리므로 혼자 실행한다. 앱은 4744, 가짜 API 주소는 4745 포트를 쓰며 `BENCH_PORT`로 바꾼다.

장시간 실행은 분리해서 띄우고 로그를 남긴다(PowerShell).

```powershell
Start-Process cmd -ArgumentList '/c npm run bench -- session --duration 3h > tmp\bench\session.log 2>&1' -WindowStyle Hidden
```

`session`은 `--interval`(기본 60s), `--edit-every`(30s), `--restart-every`(240s), `--pause-every`(90s)를 받는다. `--pause-every`마다 일시정지했다가 다시 재생하고, 이어지지 않으면 `resumeFailures`로 센 뒤 처음부터 다시 재생한다. 곡은 256초이고 앱에는 반복 재생이 없으므로 끝나기 전에 정지하고 다시 재생한다.

## Output

- 모든 결과는 `tmp/bench/results/<시각>-<scenario>/`에 쓴다. `tmp/`는 Git에 올리지 않는다.
- 일반 시나리오는 `raw.json`(환경, 실행별 지표, 구간 원자료)을 반복마다 다시 쓰고, 중앙값과 범위를 표로 출력한다.
- `session`은 `samples.jsonl`에 표본 하나를 한 줄씩 바로 덧붙인다. 중간에 멈춰도 그때까지의 자료가 남는다. 마지막에 정지·재재생·편집·되돌리기·저장·숨김 복귀를 점검해 `check` 줄로 남긴다.
- 환경에는 브라우저 버전, CPU, 논리 코어 수, 메모리, OS만 남기고 기기 이름과 사용자 이름은 남기지 않는다.

## Method

- React만 프로파일링 빌드(`react-dom/profiling`)로 바꾼 운영 빌드를 `vite preview`로 제공한다. 배포 빌드보다 React가 조금 느리다.
- Chromium을 직접 띄우고 CDP로 붙는다. Playwright가 실행한 페이지는 창을 최소화해도 `visible`이라, 숨김 구간에는 Playwright를 떼고 순수 CDP로 최소화한다. 이때 `document.visibilityState`가 실제로 `hidden`이 된다.
- 다른 창에 가려진 것은 숨김으로 보지 않는다(`--disable-backgrounding-occluded-windows`). 타이머 제한은 브라우저 기본값이다.
- 일반 측정은 음소거한다. `background`와 `session`은 소리가 나는 탭의 동작을 재야 하므로 음소거하지 않고, 마스터 음량 0.02의 프로젝트를 쓴다.
- 프로젝트는 시드가 같으면 같다. 노트 수는 전체 트랙의 합이고 곡 길이(128마디, 120BPM)는 고정이므로, 노트가 늘면 밀도가 높아진다. 화면과 `addTrack`은 트랙을 10개로 막으므로 50·100트랙은 파일 열기로만 만들 수 있는 부하 시험이다.

## Metrics

| 지표 | 정의 |
|---|---|
| `initialLoadMs` | 탐색 시작부터 데모 프로젝트의 첫 조각이 그려질 때까지 |
| `openProjectMs` | 파일 선택부터 연 프로젝트의 첫 조각이 그려질 때까지 |
| `samplesReadyMs` | 첫 Play 클릭부터 마지막 샘플 해석이 끝날 때까지 |
| `firstPlayScheduleMs`, `warmPlayScheduleMs` | Play 클릭부터 첫 음원 `start()` 호출까지 |
| `firstPlayAudibleMs`, `warmPlayAudibleMs` | 위에 그 음원의 예정 대기 시간을 더한 값. 출력 장치 지연은 포함하지 않는다 |
| `leadMedianMs`, `leadP5Ms` | 음의 예정 시작에서 예약 시점의 `AudioContext.currentTime`을 뺀 값 |
| `lateSources`, `maxLatenessMs` | 예정 시작이 지난 뒤 예약한 음원 수와 가장 큰 지연 |
| `droppedSampledNotes` | 예약 범위 안인데 음원이 만들어지지 않은 피아노·드럼 노트 수 |
| `frame*`, `droppedFrames` | `requestAnimationFrame` 콜백 간격과 건너뛴 화면 갱신 수 |
| `longTask*` | `PerformanceObserver`의 50ms 이상 작업 |
| `reactRender*`, `reactCommits` | 커밋마다의 루트 `actualDuration`(렌더 단계 시간, DOM 반영 시간은 제외) |
| `heapMB.*` | 가비지 컬렉션 뒤의 JS 힙. 해석된 오디오 버퍼는 포함하지 않는다 |
| `stylePercent`, `layoutPercent` | 재생 구간에서 메인 스레드가 스타일 계산과 레이아웃에 쓴 비율 |
| `analyserReadsPerSecond` | 초당 `AnalyserNode` 파형 읽기 횟수. 채널 하나를 읽을 때 분석기 두 개(L, R)를 읽는다 |
| `activeSources.*`, `peakActiveSources` | 시작했고 아직 `ended`가 오지 않은 음원. 앞서 예약한 음도 센다 |
| `liveAudioNodes.*` | 생성 함수로 만든 노드 중 아직 수거되지 않은 수 |
| `openAudioContexts` | 노드를 만든 `AudioContext` 중 닫지 않은 수. 닫힌 컨텍스트의 음원은 끝난 것으로 센다 |
| `resumeLateSources`, `resumeMaxLatenessMs` | 장시간 실행의 일시정지·재개 구간에서 예정 시작이 지난 뒤 시작한 음원. 재개할 때 울리던 음은 중간부터 시작해 여기에 세어지며, `lateSources`에는 넣지 않는다 |
| `pauses`, `resumeFailures` | 장시간 실행에서 일시정지 뒤 다시 재생한 횟수, 재생 위치가 움직이지 않은 횟수 |
| `firstStopResetsPosition`, `stopKeptPosition` | Stop 한 번이 재생 위치를 0으로 되돌렸는지(1이면 성공), 되돌리지 못한 횟수 |
| `maxScheduleGapMs`, `maxTimerGapMs` | 음원 예약 사이, 50ms 타이머 사이의 가장 긴 간격 |

예정 시작은 `start()` 인자가 아니라 `stop 시각 - 온전한 길이`로 구한다. 앱이 늦은 노트의 시작을 '지금'으로 당기기 때문이다. 이 방식은 모든 벤치 노트의 길이가 같다는 것에 기대며, 측정할 수 있는 지연은 노트 길이(0.25초)까지다. 그보다 늦은 노트는 만들어지지 않아 `droppedSampledNotes`에만 나타난다(신스 노트는 세지 않는다).

`meters`는 세 가지를 잰다.

- `metersOn`: 믹서를 보이고 미터를 켠 상태
- `metersOff`: 믹서는 보이고 개발자 패널의 METER 스위치로 미터만 끈 상태
- `mixerHidden`: 믹서를 숨긴 상태. 미터 구독이 모두 사라져 분석기 읽기가 멈추고 믹서 화면의 비용도 빠진다.

개발자 패널은 관리자 세션이 필요하므로 세 변형 모두 가짜 관리자 세션으로 연다. 따라서 `load`, `matrix`의 값과는 화면 구성이 조금 다르다. 변형이 여럿인 시나리오는 반복마다 변형을 번갈아 실행한다.

## Scenario

- Input: 10트랙·1천 노트 프로젝트와 재생 중 1500ms 메인 스레드 정지 (`npm run bench -- selfcheck`는 1만 노트를 쓴다).
- Steps: 정지 동안 앱의 예약 타이머가 돌지 않아 0.75초의 예약 여유가 바닥나고, 복귀 후 지난 노트를 처리한다.
- Result: `longTaskMaxMs`와 `frameMaxMs`가 1500 이상이 되고 `lateSources`, `maxLatenessMs`, `droppedSampledNotes`가 0보다 커진다.
