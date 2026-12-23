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
