# 믹서 케이스 테스트

**Document Version**: 1.0  
**Software Version**: 0.1.0  
**Last Updated**: 2026-07-26

---

## 범위
- 채널 볼륨/팬 조절
- 마스터 채널 조절
- 이펙트 체인/이펙트 토글
- 선택 트랙 동기화
- 믹서 패널 표시/리사이즈

## 환경
- 브라우저: Chromium 계열, Firefox
- OS: Windows
- 앱: Vite 개발 서버

## 테스트 데이터
- 트랙 2개 이상이 있는 프로젝트
- 믹서 패널이 보이는 상태

## 테스트 케이스

### MX-001 채널 볼륨 조절
사전조건: 믹서 패널 표시 상태
절차:
1. 트랙 1 채널의 볼륨을 올린다
2. 트랙 1 채널의 볼륨을 내린다
기대결과:
- 볼륨 값이 변경된다

### MX-002 채널 패닝 조절
사전조건: 믹서 패널 표시 상태
절차:
1. 트랙 1 채널의 패닝을 좌우로 변경한다
기대결과:
- 패닝 값이 변경된다

### MX-003 마스터 볼륨 조절
사전조건: 믹서 패널 표시 상태
절차:
1. 마스터 채널의 볼륨을 올린다
2. 마스터 채널의 볼륨을 내린다
기대결과:
- 마스터 볼륨 값이 변경된다

### MX-004 마스터 패닝 조절
사전조건: 믹서 패널 표시 상태
절차:
1. 마스터 채널의 패닝을 좌우로 변경한다
기대결과:
- 마스터 패닝 값이 변경된다

### MX-005 이펙트 체인 추가/삭제
사전조건: 믹서 패널 표시 상태
절차:
1. 트랙 1 채널에 이펙트를 추가한다
2. 추가한 이펙트를 삭제한다
기대결과:
- 이펙트가 추가되고 제거된다

### MX-006 이펙트 활성/비활성 토글
사전조건: 트랙에 이펙트가 1개 이상 존재
절차:
1. 이펙트를 비활성화한다
2. 이펙트를 다시 활성화한다
기대결과:
- 이펙트 활성 상태가 토글된다

### MX-007 선택 트랙 동기화
사전조건: 트랙 리스트와 믹서 패널이 동시에 표시
절차:
1. 트랙 리스트에서 트랙 1을 선택한다
2. 믹서에서 선택 상태가 반영되는지 확인한다
기대결과:
- 믹서 채널 선택 상태가 트랙 선택과 동기화된다

### MX-008 믹서 패널 표시 토글
사전조건: 툴바 표시 상태
절차:
1. 믹서 패널 토글을 꺼서 숨긴다
2. 다시 켜서 표시한다
기대결과:
- 믹서 패널이 정상적으로 숨김/표시된다

### MX-009 믹서 패널 리사이즈
사전조건: 믹서 패널 표시 상태
절차:
1. 믹서 리사이즈 핸들을 드래그해 높이를 늘린다
2. 다시 드래그해 높이를 줄인다
기대결과:
- 최소/최대 범위 내에서 높이가 부드럽게 변경된다

### MX-010 트랙 뮤트 (재생 중)
사전조건: 
- 믹서 패널 표시 상태
- 트랙 2개 이상이 있는 프로젝트
- 재생 중인 상태
절차:
1. 재생을 시작한다
2. 트랙 1의 M(뮤트) 버튼을 클릭한다
3. 트랙 1의 M 버튼을 다시 클릭하여 해제한다
기대결과:
- 뮤트 버튼 클릭 즉시 해당 트랙의 오디오가 중지된다
- 뮤트 해제 시 즉시 오디오가 재생된다
- 버튼이 활성 상태로 표시된다

### MX-011 트랙 솔로 (재생 중)
사전조건:
- 믹서 패널 표시 상태
- 트랙 2개 이상이 있는 프로젝트
- 재생 중인 상태
절차:
1. 재생을 시작한다
2. 트랙 1의 S(솔로) 버튼을 클릭한다
3. 트랙 1의 S 버튼을 다시 클릭하여 해제한다
기대결과:
- 솔로 버튼 클릭 즉시 다른 트랙의 오디오가 중지되고 트랙 1만 재생된다
- 솔로 해제 시 모든 트랙이 다시 재생된다
- 솔로 활성 트랙의 S 버튼이 활성 상태로 표시된다
- 다른 트랙의 M 버튼이 자동 뮤트 상태로 표시된다

### MX-012 뮤트/솔로 즉시 적용
사전조건:
- 믹서 패널 표시 상태
- 트랙 2개 이상이 있는 프로젝트
- 재생 중인 상태
절차:
1. 재생을 시작한다
2. 트랙 1의 M 버튼을 클릭한다
3. 트랙 2의 S 버튼을 클릭한다
4. 트랙 2의 S 버튼을 해제한다
5. 트랙 1의 M 버튼을 해제한다
기대결과:
- 각 버튼 클릭 즉시 오디오 출력이 변경된다
- 지연 없이 즉시 반영된다
- 버튼 상태가 정확하게 표시된다

### MX-013 솔로 트랙 뮤트 시 자동 뮤트 해제
사전조건:
- 믹서 패널 표시 상태
- 트랙 3개 이상이 있는 프로젝트
- 재생 중인 상태
절차:
1. 재생을 시작한다
2. 트랙 1의 S(솔로) 버튼을 클릭한다
3. 트랙 2와 트랙 3이 자동 뮤트 상태인지 확인한다
4. 트랙 1의 M(뮤트) 버튼을 클릭한다
5. 트랙 2와 트랙 3의 자동 뮤트 상태를 확인한다
기대결과:
- 트랙 1의 솔로가 활성화되면 트랙 2, 3이 자동 뮤트 상태가 된다
- 트랙 1의 뮤트를 누르면 트랙 1의 솔로가 해제되고 뮤트가 활성화된다
- 트랙 1이 솔로이면서 뮤트이면 사실상 아무 소리도 나지 않으므로, 트랙 2, 3의 자동 뮤트가 해제된다
- 트랙 2, 3의 M 버튼이 비활성 상태로 표시된다

## Remove Solo Tracks

- Input: 솔로 트랙 두 개, 자동 음소거 트랙 한 개, 수동 음소거 트랙 한 개
- Steps: 솔로 트랙을 차례로 삭제하며 각 단계에서 재생할 음표를 확인한다.
- Result: 첫 번째 삭제 후 자동 음소거가 유지된다. 마지막 솔로가 사라지면 자동 음소거만 풀리고 수동 음소거는 유지된다.
- Test: [scripts/store-tests/index.ts](../../../../scripts/store-tests/index.ts) — deleting the last solo clears automatic mutes and restores playback · deleting one of multiple solos preserves automatic and manual mutes
- Design: [Mixer](../../../design/editor/40-mixer.md)

## Remote Solo Removal

- Input: 게스트가 로컬에서 솔로로 설정한 트랙과 자동 음소거된 다른 트랙
- Steps: 원격 삭제 이벤트와 삭제 후의 전체 프로젝트를 각각 별도로 수신한다.
- Result: 두 경우 모두 자동 음소거가 해제된다. 게스트의 음소거 설정은 상대에게 전송되지 않는다.
- Test: [scripts/sync-tests/index.ts](../../../../scripts/sync-tests/index.ts) — remote track removal clears last solo mutes without echoing local flags · snapshot removal of last local solo clears automatic mutes and preserves manual mute
- Design: [Mixer](../../../design/editor/40-mixer.md)

## Level Meter Fixed Levels

- Input: 진폭 0, 0.06, 0.2, 0.45, 0.65, 0.85, 1과 좌우가 다른 진폭, 두 테마
- Steps: 재생 중 분석기 값을 정하고 테마를 바꾼 뒤 정지한다.
- Result: 바 0, 2, 4, 9, 13, 17, 20개가 켜지고 좌우가 따로 표시된다. 테마의 색이 적용되고 정지 뒤 무음이면 모두 꺼진다.
- Test: [e2e/mixer-meters.spec.ts](../../../../e2e/mixer-meters.spec.ts) — meters show fixed levels per side in both themes
- Design: [Mixer](../../../design/editor/40-mixer.md#level-meters)

## Level Meter Renders

- Input: 정지 상태에서 바뀌는 분석기 값
- Steps: React commit 수를 세며 레벨을 바꾼다.
- Result: 바는 바뀌고 commit은 늘지 않는다.
- Test: [e2e/mixer-meters.spec.ts](../../../../e2e/mixer-meters.spec.ts) — level changes alone commit nothing in React
- Design: [Mixer](../../../design/editor/40-mixer.md#level-meters)

## Level Meter Out Of View

- Input: 40트랙 프로젝트
- Steps: 화면 밖 채널의 레벨과 테마를 바꾼 뒤 스크롤한다.
- Result: 화면 밖에서는 그리지 않고, 돌아오면 현재 레벨과 색이 보인다.
- Test: [e2e/mixer-meters.spec.ts](../../../../e2e/mixer-meters.spec.ts) — a meter scrolled out of view shows the current level when it returns
- Design: [Mixer](../../../design/editor/40-mixer.md#level-meters)

## Level Meter Unmount

- Input: 레벨이 보이는 믹서
- Steps: 믹서를 숨기고 테마를 바꾼 뒤 다시 표시한다.
- Result: 숨긴 동안 분석기를 읽지 않고 오류가 없으며, 다시 표시하면 레벨이 보인다.
- Test: [e2e/mixer-meters.spec.ts](../../../../e2e/mixer-meters.spec.ts) — hiding the mixer stops the analyser reads and showing it draws again
- Design: [Mixer](../../../design/editor/40-mixer.md#level-meters)

## Level Meter Switch

- Input: 관리자 세션과 재생 중인 프로젝트
- Steps: 개발자 패널의 METER를 끄고 레벨을 바꾼 뒤 켠다.
- Result: 끄면 미터가 사라지고 분석기를 읽지 않는다. 켜면 현재 레벨이 보인다.
- Test: [e2e/mixer-meters.spec.ts](../../../../e2e/mixer-meters.spec.ts) — the meter switch removes and restores the meters during playback
- Design: [Mixer](../../../design/editor/40-mixer.md#level-meters)

## Level Meter Party Time

- Input: 신호가 없는 프로젝트
- Steps: 첫 트랙 이름을 `Jace is cool.`로 바꾼다.
- Result: 가짜 레벨로 바가 켜진다.
- Test: [e2e/mixer-meters.spec.ts](../../../../e2e/mixer-meters.spec.ts) — party time moves the meters without any signal
- Design: [Mixer](../../../design/editor/40-mixer.md#level-meters)

## Level Meter Pixel Positions

- Input: 높이 301px의 미터 상자와 배율 1, 1.25, 1.5, 1.75, 2
- Steps: 바 위치를 계산한다.
- Result: 바 사이 간격은 1px이고 캔버스 경계는 CSS px와 장치 px 모두 정수다.
- Test: [scripts/unit-tests/index.ts](../../../../scripts/unit-tests/index.ts) — layoutMeter places bars on the pixels of the former flex column · layoutMeter keeps the canvas on whole CSS and device pixels at fractional scales
- Design: [Mixer](../../../design/editor/40-mixer.md#level-meters)

## Level Meter Pixel Ratio Change

- Input: 재생 중인 믹서
- Steps: 창 크기는 그대로 두고 화면 배율만 1.25, 1.5로 바꾼다.
- Result: 캔버스의 크기, 위치, 그림이 그 배율에서 새로 만든 미터와 같다.
- Test: [e2e/mixer-meters.spec.ts](../../../../e2e/mixer-meters.spec.ts) — a change of the pixel ratio alone measures and draws the meters again
- Design: [Mixer](../../../design/editor/40-mixer.md#level-meters)

## Level Meter Fractional Scroll

- Input: 배율 1.25의 좁은 믹서
- Steps: 가로로 스크롤하고 멈춘다.
- Result: 캔버스의 왼쪽 가장자리가 장치 픽셀에 놓인다.
- Test: [e2e/mixer-meters.spec.ts](../../../../e2e/mixer-meters.spec.ts) — a fractional scale keeps the canvas on device pixels after horizontal scrolling
- Design: [Mixer](../../../design/editor/40-mixer.md#level-meters)
