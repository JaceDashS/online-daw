# Architecture Overview

## Feedback Composer

The app opens feedback locally and retains the existing comments API and authentication boundary. See [Feedback Dialog Design](../design/app/98-feedback-dialogs.md) for the UI and transport paths.

## Project Recovery

`src/core/recovery/` listens to the project store events and keeps a local copy of unsaved work in IndexedDB. Playback and collaboration do not depend on it. See [Project Recovery Design](../design/app/70-project-recovery.md).

## Lazy Loaded Parts

첫 화면에 필요 없는 코드는 따로 받는다. MIDI 에디터는 처음 열 때, 협업 버튼과 협업 코드는 툴바를 그린 직후에, 개발자 패널과 어드민 미리보기 패널은 볼 수 있는 사용자에게만 불러온다.

- Input: 일반 사용자의 첫 접속
- Steps: 메인 청크와 react-vendor를 받고 협업 청크를 이어서 받는다.
- Result: 관리자 패널 청크는 요청하지 않는다.

[Data flow](20-data-flow.md)
