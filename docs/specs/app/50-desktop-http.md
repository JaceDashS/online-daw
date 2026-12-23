# Desktop HTTP

Electron에서 HTTP 요청을 취소하면 호출자는 즉시 `AbortError`를 받고 네트워크 요청도 종료된다. 전송 전에 취소된 요청은 시작하지 않는다. 응답 본문까지 30초 안에 도착하지 않으면 요청을 종료한다. 호출자가 설정한 더 짧은 제한은 그대로 적용한다.

- Input: 응답이 없는 협업 방 생성 요청
- Steps: 호출자의 10초 제한으로 요청을 취소한다.
- Result: 사용자는 다시 시도할 수 있고 취소한 요청은 더 이상 응답을 기다리지 않는다.

[Design](../../design/app/50-desktop-http.md) · [API](../../api/20-desktop-http.md)
