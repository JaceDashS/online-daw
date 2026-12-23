# Product Navigation

The unused About placeholder component and its empty stylesheet are removed. About Developer opens https://jace-s.com/about in a separate tab; the removed internal About placeholder is not used.

- Design: [Navigation](../../design/app/10-navigation.md).

## Example
- Input: Online Sequencer.
- Steps: Open the sequencer and inspect its navigation.
- Expected result: No About entry is shown and no import references the removed placeholder.

## BPM Field Without Edits

BPM 입력란을 선택했다가 입력 없이 벗어나면 템포를 바꾸지 않는다.

- Input: 116.999… BPM처럼 소수 템포가 있는 프로젝트
- Steps: BPM 입력란을 선택한 뒤 벗어난다.
- Result: 템포가 그대로다.

[Design](../../design/app/10-navigation.md#bpm-field-without-edits) · [Test cases](../../testing/test-cases/app/10-navigation.md#bpm-field-without-edits)

## BPM Drag Focus

BPM 값을 드래그해 바꾼 뒤에는 입력란에 포커스가 남지 않아 단축키가 바로 동작한다.

- Input: BPM 값
- Steps: 위아래로 드래그하고 놓는다.
- Result: BPM이 바뀌고 입력란은 포커스가 없다.

[Design](../../design/app/10-navigation.md#bpm-drag-focus) · [Test cases](../../testing/test-cases/app/10-navigation.md#bpm-drag-focus)

## BPM Wheel

BPM 입력란 위에서 휠을 굴리면 템포만 바뀌고 주변 패널은 스크롤되지 않는다.

- Input: 120 BPM과 스크롤 가능한 도구 모음
- Steps: BPM 위에서 휠을 아래로 한 번 굴린다.
- Result: 119 BPM이 되고 스크롤 위치는 그대로다.

[Design](../../design/app/10-navigation.md#bpm-wheel) · [Test cases](../../testing/test-cases/app/10-navigation.md#bpm-wheel)
