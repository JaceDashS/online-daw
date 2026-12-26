# Mixer

마지막 솔로 트랙을 삭제하면 남은 트랙에서 솔로 때문에 걸린 자동 음소거를 해제한다. 사용자가 직접 설정한 음소거는 유지한다. 다른 솔로 트랙이 남아 있으면 자동 음소거도 유지한다. 협업 중 트랙이 사라질 때도 각 사용자의 로컬 솔로 설정을 기준으로 판단한다.

- Input: A는 솔로, B는 자동 음소거, C는 수동 음소거 상태다.
- Steps: A를 삭제하고 남은 트랙의 음표를 재생한다.
- Result: B만 들리고 C의 수동 음소거는 유지된다.

[Design](../../design/editor/40-mixer.md) · [Tests](../../testing/test-cases/editor/40-mixer.md#remove-solo-tracks) · [Collaboration protocol](../collaboration/12-protocol.md)

## Level Meters

트랙과 마스터 채널은 좌우 레벨 미터를 하나씩 둔다. 미터는 바 20개이며 -60dB부터 0dB까지를 진폭으로 균등하게 나눈 값이 각 바의 임계값이다. 임계값이 -12dB, -6dB, -3dB, -1dB 이상인 바는 차례로 노랑, 주황, 주황빨강, 빨강이고 그 아래는 초록이다. 색과 꺼진 색은 테마를 따르며 재생 중 테마를 바꿔도 반영된다.

- 초당 30번 갱신한다. 올라갈 때는 바로, 내려갈 때는 서서히 줄고 신호가 없으면 모두 꺼진다. 바는 색이 번지는 효과 없이 바뀐다.
- 화면 밖으로 스크롤된 미터는 그리지 않고, 돌아오면 현재 레벨을 보여준다.
- 개발자 패널의 METER를 끄거나 믹서를 숨기면 미터가 사라지고 분석기를 읽지 않는다.
- 재생하거나 울리는 음 없이 10초 동안 무음이면 분석기 읽기를 멈춘다.
- 파티타임에는 신호와 상관없이 가짜 레벨을 보여준다.

예시:

- Input: 마스터의 왼쪽 진폭 0.2, 오른쪽 진폭 0.85
- Steps: 다음 갱신에서 레벨을 읽는다.
- Result: 왼쪽은 바 4개, 오른쪽은 17개가 켜진다.

[Design](../../design/editor/40-mixer.md#level-meters) · [Tests](../../testing/test-cases/editor/40-mixer.md#level-meter-fixed-levels)
