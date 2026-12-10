# 테스트 시나리오

**Document Version**: 1.0  
**Software Version**: 0.1.0  
**Last Updated**: 2026-01-14

---

## 1. 정상 플로우
- 호스트 "Host" 클릭 → 서버에서 룸 코드 생성 및 반환 (로그인 6시간·비로그인 1시간 유지)
- 호스트 "Allow Join" 클릭 → 60초 동안 조인 허용
- 참가자 조인 → 조인 허용 여부 확인 → P2P 연결 수립
- 호스트가 초기 프로젝트 상태 전송 → 참가자가 상태 수신 및 적용
- 60초 후 조인 허용 만료 → 새로운 참가자 조인 불가, 기존 P2P 연결 유지
- 방 만료 시 → 서버 룸 만료 및 이벤트 수신 확인

## 2. Star 토폴로지 통신
- 게스트1 변경 → Host → 게스트2, 게스트3 브로드캐스트 확인

## 3. 네트워크 장애
- 연결 끊김 → 자동 재연결
- 서버 룸 만료 후 P2P 재연결 시도

## 4. 다중 참가자
- 호스트 + 3명 참가자 동시 연결
- 모든 게스트가 Host와만 직접 연결 확인

## 5. 동시 편집
- 여러 게스트가 동시에 편집 → Host에서 충돌 해결

## 6. 호스트 재시작
- 호스트가 호스팅 중 "Host" 클릭 → 재호스팅 차단 확인
- 호스팅 종료 후 새 룸 생성 → 새로운 룸 코드 발급 확인

---

## Compound note conflict

- Input: Host and guest share a clip with one note.
- Steps: Split, merge, undo and redo, then replay a patch against a stale note.
- Result: Four edits converge without echo. A stale patch leaves the clip intact and requests authoritative repair.

## Framed snapshot

- Input: A 10,000-note score with a Unicode track name and a 4 KiB channel.
- Steps: Transfer the score, then repeat with a missing middle frame.
- Result: Complete transfer installs identical data once. A broken transfer triggers recovery without publishing a partial score.

## Superseded mixer timer

- Input: Host pan has a trailing update and volume has a separate timer.
- Steps: Accept a newer guest pan and advance time past both timers.
- Result: Pan stays at the guest value across peers and volume still sends its trailing update.

## Missing parent track

- Input: Two clips arrive before their parent track.
- Steps: Remove the first, move the second, then add the track.
- Result: Only the second clip appears, at its updated position. Duplicate envelopes do not apply twice.
