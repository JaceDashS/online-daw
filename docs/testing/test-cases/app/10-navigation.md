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
