# Undo History Test Cases

- Design: [Undo History Design](../../../design/app/95-undo-history.md)
- Spec: [Undo History](../../../specs/app/95-undo-history.md)

## Restore Deleted Track

- Input: 파트가 있는 트랙과 그 전의 파트 편집 기록
- Steps: 삭제, 되돌리기, 다시 실행을 반복한다.
- Result: 트랙이 자리와 내용을 되찾고 앞선 기록도 새 ID에 적용된다.
- Test: `scripts/history-tests/index.ts`, `e2e/clipboard-undo.spec.ts` → "brings a deleted track back with its parts, and redoes the deletion"

## Shared Order And Gestures

- Input: 템포 입력과 볼륨 페이더 끌기
- Steps: `Ctrl+Z`를 두 번 누른다.
- Result: 끌기 전체가 먼저, 템포가 다음에 되돌아온다.
- Test: `e2e/clipboard-undo.spec.ts` → "undoes a volume drag and a typed tempo in one step each"

## Restore In A Room

- Input: 호스트와 게스트가 있는 방
- Steps: 한쪽이 트랙을 삭제하고 되돌린다. 역할을 바꿔 반복한다.
- Result: 양쪽에 트랙과 파트가 같은 순서로 돌아온다.
- Test: `e2e/collaboration.spec.ts` → "restores a deleted track with its parts on the other side", `scripts/sync-tests/index.ts`

## Peer Changed The Value

- Input: 내가 바꾼 볼륨을 상대가 다시 바꾼 상태
- Steps: 내가 `Ctrl+Z`를 누른다.
- Result: 상대의 값을 덮어쓰지 않는다.
- Test: `scripts/history-tests/index.ts`
