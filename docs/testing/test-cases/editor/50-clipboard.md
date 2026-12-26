# Clipboard Test Cases

- Design: [Clipboard Design](../../../design/editor/50-clipboard.md)
- Spec: [Clipboard](../../../specs/editor/50-clipboard.md)

## Parts Keep Distances

- Input: 두 트랙의 파트를 복사하고 원래 트랙 하나를 삭제한 상태
- Steps: 다른 트랙을 선택하고 붙여넣는다.
- Result: 거리는 유지되고, 트랙이 없는 파트만 선택한 트랙에 놓인다. 실행 취소 한 번으로 모두 사라진다.
- Test: `scripts/store-tests/index.ts`

## Notes Past Part End

- Input: 파트 끝 근처의 붙여넣기 위치와 여러 노트
- Steps: 붙여넣거나 복제한다.
- Result: 붙여넣기는 묶음을 당기고, 들어가지 않는 노트는 개수를 알린다.
- Test: `scripts/store-tests/index.ts`

## Text Field Copy And Paste

- Input: 파트를 복사한 뒤 연 트랙 이름 입력 칸
- Steps: 글자를 전체 선택해 복사하고 끝에 붙여넣는다.
- Result: 글자만 붙고 파트 수는 그대로이다.
- Test: `e2e/clipboard-undo.spec.ts` → "leaves copy and paste in a text field to the browser"

## Long Part Duplicate Is Visible

- Input: 화면보다 긴 파트를 선택한 상태
- Steps: 툴바의 Duplicate를 누른다.
- Result: 복사본이 화면에 보인다.
- Test: `e2e/clipboard-undo.spec.ts` → "brings the copy of a long part into view with the toolbar button"

## Cut And Paste Across Parts

- Input: 노트 두 개인 파트
- Steps: 모두 잘라내 다른 파트에 붙여넣고 실행 취소한다.
- Result: 노트가 붙었다가 한 번에 사라진다.
- Test: `e2e/clipboard-undo.spec.ts` → "copies notes between parts and keeps the clipboard"
