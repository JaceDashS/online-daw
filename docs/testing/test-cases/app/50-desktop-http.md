# Desktop HTTP

[Design](../../../design/app/50-desktop-http.md)

## Renderer Cancellation

- Input: 취소 신호를 가진 요청과 모의 Electron API
- Steps: 요청 전, 대기 중, 정상 응답 후에 각각 취소한다.
- Result: 전송 전에는 IPC를 호출하지 않고 대기 중에는 한 번만 취소한다. 완료한 응답은 그대로 읽을 수 있다.
- Test: [electron-transport-tests.ts](../../../../scripts/unit-tests/electron-transport-tests.ts) — Electron transport aborts locally immediately and sends a request-scoped cancel

## Main Process Lifetime

- Input: 같은 ID를 사용하는 두 창과 로컬 HTTP 서버
- Steps: 한글을 여러 조각으로 보내고 헤더 또는 본문을 지연하거나 중간에 끊는다. 한 창에서 취소하고 다른 창은 닫는다.
- Result: 정상 응답의 한글이 보존된다. 끊긴 응답과 시간 초과는 실패하며 취소는 다른 창에 영향을 주지 않는다. 종료 후 리스너가 남지 않고 같은 ID를 다시 쓸 수 있다.
- Test: [electron-transport-tests.ts](../../../../scripts/unit-tests/electron-transport-tests.ts) — native HTTP handles UTF8, cancellation isolation, total deadlines, disposal and broken bodies
