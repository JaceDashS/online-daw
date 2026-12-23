# Navigation Scenarios

- Design: [Navigation](../../../design/app/10-navigation.md).

## Navigation Without About
- Input: Online Sequencer.
- Steps: Open the sequencer and inspect its navigation.
- Expected result: No About entry is shown and no import references the removed placeholder.
- Verification 2026-11-13: Production build passed. Reference search confirmed the deleted placeholder has no consumers.

## BPM Field Without Edits

- Input — 116.999… BPM처럼 소수 템포가 있는 프로젝트
- Steps — BPM 입력란을 선택한 뒤 벗어난다.
- Result — 템포가 그대로다.
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — leaving the BPM field without typing keeps an imported fractional tempo

[Specification](../../../specs/app/10-navigation.md#bpm-field-without-edits) · [Design](../../../design/app/10-navigation.md#bpm-field-without-edits)

## BPM Drag Focus

- Input — BPM 값
- Steps — 위아래로 드래그하고 놓는다.
- Result — BPM이 바뀌고 입력란은 포커스가 없다.
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — dragging the BPM value does not leave the field focused

[Specification](../../../specs/app/10-navigation.md#bpm-drag-focus) · [Design](../../../design/app/10-navigation.md#bpm-drag-focus)

## BPM Wheel

- Input — 스크롤 가능한 도구 모음의 BPM 입력란
- Steps — 휠을 아래로 한 번 굴린다.
- Result — 템포가 1 줄고 도구 모음은 스크롤되지 않는다.
- Test — [editing.spec.ts](../../../../e2e/editing.spec.ts) — wheel over the BPM field changes the tempo without scrolling the toolbar

[Specification](../../../specs/app/10-navigation.md#bpm-wheel) · [Design](../../../design/app/10-navigation.md#bpm-wheel)

## QA Note Preservation

- Input — 서버 사전 점검으로 BLOCKED가 된 QA 시나리오에 적은 메모
- Steps — `/qa`에서 서버가 없는 상태와 있는 상태로 각각 다시 확인한다.
- Result — 사용자가 적은 메모가 그대로 남는다.
- Test — [Panels E2E](../../../../e2e/panels.spec.ts)
