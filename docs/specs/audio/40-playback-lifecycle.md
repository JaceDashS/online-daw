# Playback Lifecycle

곡 중간에서 재생을 시작하거나 재개할 때, 또는 재생 중 위치를 옮길 때는 해당 위치를 지나는 음의 남은 구간을 한 번만 재생한다. 이미 끝난 음은 제외하고 정확히 그 위치에서 시작하는 음은 일반 예약으로 처리한다. 음소거와 솔로 설정은 그대로 적용한다.

- Input: 0초부터 2초까지의 C4, 1초부터 3초까지의 C♯4, 1초에 끝나는 D4
- Steps: 1초로 이동한다.
- Result: C4는 남은 1초, C♯4는 전체 2초가 재생된다. D4는 다시 시작되지 않는다.

## Track Removal

트랙을 삭제하거나 다른 프로젝트를 열면 사라진 트랙의 음원과 이펙트, 미터 연결 및 대기 중인 예약을 정리한다. 공유 샘플과 남아 있는 트랙의 재생은 유지한다.

- Input: 피아노 트랙 A와 B가 같은 샘플을 기다리는 상태
- Steps: A를 삭제한 후 샘플 로딩을 완료한다.
- Result: A는 재생되지 않고 B는 예정대로 재생할 수 있다.

[Design](../../design/audio/40-playback-lifecycle.md) · [Tests](../../testing/test-cases/audio/40-playback-lifecycle.md#resume-active-notes)
