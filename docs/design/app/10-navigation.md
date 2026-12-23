# Navigation Design

- Input: Application entry and navigation actions.
- Output: Product views without creator About navigation.
- Code: src/components/Floating/.
- Implementation: The unused About placeholder component and its empty stylesheet are removed. About Developer opens https://jace-s.com/about in a separate tab; the removed internal About placeholder is not used.
- Spec: [Navigation](../../specs/app/10-navigation.md).
- Architecture: [Overview](../playback/15-playback-architecture.md).
- Scenarios: [Navigation](../../testing/test-cases/app/10-navigation.md).

## Example
- Input: Online Sequencer.
- Steps: Open the sequencer and inspect its navigation.
- Expected result: No About entry is shown and no import references the removed placeholder.

## BPM Field Without Edits

[BpmControl.tsx](../../../src/components/Toolbar/BpmControl.tsx)는 값이 그대로면 `onBpmChange`를 호출하지 않고 현재 프로젝트 값을 다시 표시한다.

- Input — 116.999… BPM처럼 소수 템포가 있는 프로젝트
- Output — 템포가 그대로다.

[Specification](../../specs/app/10-navigation.md#bpm-field-without-edits) · [Test cases](../../testing/test-cases/app/10-navigation.md#bpm-field-without-edits) · [Architecture](../../architecture/20-data-flow.md)

## BPM Drag Focus

[BpmControl.tsx](../../../src/components/Toolbar/BpmControl.tsx)는 이동 여부를 ref에 두고, 드래그가 끝나면 입력란에서 포커스를 뺀다.

- Input — BPM 값
- Output — BPM이 바뀌고 입력란은 포커스가 없다.

[Specification](../../specs/app/10-navigation.md#bpm-drag-focus) · [Test cases](../../testing/test-cases/app/10-navigation.md#bpm-drag-focus) · [Architecture](../../architecture/20-data-flow.md)

## BPM Wheel

[BpmControl.tsx](../../../src/components/Toolbar/BpmControl.tsx)는 passive인 React `onWheel` 대신 [useNonPassiveWheel.ts](../../../src/hooks/useNonPassiveWheel.ts)를 사용한다.

- Input — 휠 이벤트
- Output — 1씩 바뀐 BPM

[Specification](../../specs/app/10-navigation.md#bpm-wheel) · [Test cases](../../testing/test-cases/app/10-navigation.md#bpm-wheel) · [Architecture](../../architecture/20-data-flow.md)
