# Audio Clip Memory

한 시간짜리 [오디오 조각](../design/audio/90-audio-tracks.md)의 메모리와 소리가 나기까지의 시간이다.

## One Hour Playback

- 날짜: 2026-12-27
- 환경: Windows 11, AMD Ryzen 5 9600X, 32 GB, Playwright의 headless Chromium, Vite 개발 서버
- 입력: 605.6 MB WAV(44.1kHz 스테레오 16비트, 1시간), 출력은 컨텍스트 기본 샘플레이트
- 방법: 임시 Playwright 시험에서 파일을 가져와 Play를 누르고 약 8초 재생했다. JavaScript 힙은 페이지에서, 프로세스 메모리는 렌더러의 private memory를 표본으로 읽었다.

| 항목 | 값 |
| --- | --- |
| 가져오기 | 1.98초 |
| 가져오기 시작부터 파형 | 4.9초 |
| Play부터 첫 소리 | 74–79 ms, 두 번째 재생 50–78 ms |
| JavaScript 힙 | 시작 12 MB, 최대 20 MB |
| 렌더러 private memory | 시작 120 MB, 최대 181 MB, 끝 142 MB |

한 번의 측정이며 목표 값이 아니다.

## Seek During Playback

- 날짜: 2026-12-27
- 환경: 위와 같음
- 입력: 635 MB WAV(44.1kHz 스테레오 16비트, 1시간)
- 방법: 재생 중에 룰러를 눌러 옮기고, 누른 때부터 첫 조각이 울리도록 예약된 시각까지를 쟀다.

| 옮긴 위치 | 첫 소리 |
| --- | --- |
| 30분 | 109 ms |
| 50분 | 106 ms |
| 10분 | 99 ms |
