# Desktop HTTP

The renderer passes `requestId`, `url`, and optional `method`, `headers` and string `body` through `electronAPI.httpRequest`. The preload invokes `http-request`. The main process returns `{ ok, status, body }` with a UTF-8 string body. The preload exposes `json()` and `text()` to the renderer.

`electronAPI.httpRequestCancel(requestId)` sends `http-request-cancel`. Only a request belonging to the calling WebContents can be cancelled. Completion and repeated cancellation release no other request. Network failures, incomplete responses and timeouts reject the request.

- Input: Two windows with the same request ID.
- Steps: Cancel the request in the first window.
- Result: The first request rejects and the second remains independent.

[Design](../design/app/50-desktop-http.md) · [Tests](../testing/test-cases/app/50-desktop-http.md)
