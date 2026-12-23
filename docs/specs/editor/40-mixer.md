# Mixer

마지막 솔로 트랙을 삭제하면 남은 트랙에서 솔로 때문에 걸린 자동 음소거를 해제한다. 사용자가 직접 설정한 음소거는 유지한다. 다른 솔로 트랙이 남아 있으면 자동 음소거도 유지한다. 협업 중 트랙이 사라질 때도 각 사용자의 로컬 솔로 설정을 기준으로 판단한다.

- Input: A는 솔로, B는 자동 음소거, C는 수동 음소거 상태다.
- Steps: A를 삭제하고 남은 트랙의 음표를 재생한다.
- Result: B만 들리고 C의 수동 음소거는 유지된다.

[Design](../../design/editor/40-mixer.md) · [Tests](../../testing/test-cases/editor/40-mixer.md#remove-solo-tracks) · [Collaboration protocol](../collaboration/12-protocol.md)
