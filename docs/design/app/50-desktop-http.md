# Desktop HTTP

[ElectronTransport.request](../../../src/transport/ElectronTransport.ts)는 요청마다 ID를 만들고 취소 신호를 [preload](../../../electron/preload.ts)에 별도 메시지로 전달한다. [main](../../../electron/main.ts)은 요청을 보낸 창과 ID를 [HttpRequestRegistry](../../../electron/httpRequest.ts)에 넘긴다. `request`는 HTTP 또는 HTTPS 응답을 끝까지 받은 뒤 UTF-8로 해석한다. `cancel`은 같은 창과 ID가 일치하는 요청만 중지한다. 종료 시 타이머, 창 종료 리스너와 등록 항목을 제거한다.

```mermaid
flowchart LR
  A[Renderer] -->|Request ID| B[Main process]
  B --> C[HTTP request]
  A -->|Cancel ID| B
  C -->|Complete| D[UTF8 response]
  B -->|Abort or deadline| E[Close request]
```

- Input: 응답 헤더만 받은 요청
- Steps: 본문을 기다리는 동안 창을 닫는다.
- Result: 해당 창의 요청이 종료되고 대기 중인 자원이 정리된다.

[Specification](../../specs/app/50-desktop-http.md) · [Architecture](../../architecture/20-data-flow.md) · [API](../../api/20-desktop-http.md) · [Tests](../../testing/test-cases/app/50-desktop-http.md)
