# Instruments

트랙에서 고를 수 있는 악기와, 모르는 악기 ID를 다루는 방법이다. 새 악기는 모두 브라우저에서 합성하며 샘플을 내려받지 않는다.

- [Design](../../design/audio/50-instruments.md)
- [Test Cases](../../testing/test-cases/audio/50-instruments.md)

## Instrument List

| 묶음 | 악기 | 저장 ID | 소리 | 내보낼 program | 가져올 program |
|---|---|---|---|---|---|
| Keys | Piano | `piano` | 샘플 | 0 | 0~3 |
| Keys | Electric Piano | `electric-piano` | FM, 누르고 있어도 감쇠 | 4 | 4~5 |
| Keys | Organ | `organ` | 배음 합성, 지속 | 16 | 16~23 |
| Keys | Mallet | `mallet` | FM 종소리, 빠른 감쇠 | 11 | 8~14, 47, 112~114 |
| Percussion | Drum | `drum` | 샘플 | 채널 10 | 채널 10 |
| Guitar and Pluck | Acoustic Guitar | `acoustic-guitar` | 배음 합성과 피크 소음, 감쇠 | 25 | 24~25 |
| Guitar and Pluck | Electric Guitar | `electric-guitar` | 겹친 배음 합성, 긴 감쇠 | 27 | 26~31 |
| Guitar and Pluck | Pluck | `pluck` | 필터가 닫히는 짧은 감쇠 | 46 | 6~7, 15, 45~46, 104~108 |
| Bass | Bass | `bass` | 기존 소리 | 33 | 32~37 |
| Bass | Synth Bass | `synth-bass` | 공명 필터 | 38 | 38~39 |
| Orchestra | Strings | `strings` | 늦게 시작하는 비브라토 | 48 | 40~44, 48~51, 110 |
| Orchestra | Brass | `brass` | 열리는 필터 | 61 | 55~63 |
| Orchestra | Woodwind | `woodwind` | 플루트 계열, 숨소리 | 73 | 64~79, 109, 111 |
| Orchestra | Choir | `choir` | 고정 공명 대역("아") | 52 | 52~54 |
| Synth | Pad | `pad` | 기존 소리 | 89 | 88~103 |
| Synth | Lead | `lead` | 기존 소리 | 80 | 80~87 |

- Piano, Drum, Bass, Pad, Lead의 ID, 소리, 음량은 바꾸지 않는다.
- 트랙의 악기 선택 상자는 위 묶음으로 나누어 보여 준다.
- 모든 악기는 건반 연주(길이를 모르는 음), 서스테인 페달, 피치 벤드, 반복 끝, 정지, 뮤트와 솔로, 음 중간에서 시작하는 재생, 레벨 미터를 지원한다.
- 감쇠 악기(Electric Piano, Mallet, 두 Guitar, Pluck)는 건반을 누르고 있어도 작아지며, 음 중간에서 재생을 시작하면 그만큼 작아진 소리로 시작한다.
- 어떤 음도 시작, 끝, 중단에서 딱 소리를 내지 않는다. 기존 Bass, Pad, Lead, Piano의 건반 떼기는 [Known Limits](#known-limits)를 따른다.

## Unknown Instrument IDs

- 이 버전에 없는 ID는 저장 값을 그대로 둔 채 **Piano로 소리 낸다**. 선택 상자는 `Unknown (plays as Piano)`를 보여 주며, 사용자가 다른 악기를 고르기 전에는 값이 바뀌지 않는다. MIDI로 내보낼 때는 program을 쓰지 않는다.
- `audio`는 오디오 트랙이 쓰는 ID다. 노트 소리를 내지 않는다.
- Example: 더 새로운 버전이 `marimba`로 저장한 곡을 연다. 그 트랙은 피아노로 들리고, 저장하면 `marimba`가 남는다.

## Older Versions

새 ID를 모르는 이전 웹 화면과 데스크톱 앱(방 참가자 포함)은 다음과 같이 동작한다.

- 새 악기 트랙은 재생과 건반 연주에서 **소리가 나지 않는다**. 편집기의 음 미리듣기는 피아노로 들린다.
- 선택 상자는 `Piano`를 보여 주지만 저장 값은 새 ID 그대로다. 저장, 복구 사본, 협업 동기화에서도 남는다.
- MIDI로 내보내면 program을 쓰지 않는다. 가져온 MIDI의 원래 program이 있는 트랙은 그 번호를 쓴다.
- 사용자가 선택 상자에서 악기를 고르면 그 값으로 바뀌고 방에도 전달된다.

## Known Limits

Bass, Pad, Lead, Piano는 건반을 뗄 때 음량이 먼저 한 번에 낮아진 뒤 줄어들 수 있다. 기존 소리를 바꾸지 않기 위해 이번 변경에서 고치지 않았다.
