# Instrument Voice Cost

합성 악기의 음을 64개 동시에 렌더링하는 비용과, 같은 조건에서 잰 음량·음높이다. 설계는 [Instruments](../design/audio/50-instruments.md)에 있다.

## Method

- 날짜: 2026-12-27. Playwright의 headless Chromium, `OfflineAudioContext` 48 kHz.
- 명령: `INSTRUMENT_REPORT=1 npx playwright test e2e/instrument-sound.spec.ts`
- 비용: 음 36~99의 64음을 3.4초씩 4초 버퍼에 렌더링한 시간의 9회 중앙값. Pad를 1로 둔 비율이다.
- 음량: 음 60, velocity 100, 1초 음의 integrated loudness(LUFS)와 최대 진폭(dBFS). 트랙과 마스터를 거친 왼쪽 채널이다.

## Results

| 악기 | Pad 대비 | 음 하나의 노드 | LUFS | 최대 진폭 |
|---|---|---|---|---|
| Electric Piano | 1.50 | oscillator 2, gain 3, filter 1 | -26.1 | -17.4 |
| Organ | 1.54 | oscillator 2, gain 3, filter 1 | -25.0 | -18.6 |
| Mallet | 1.56 | oscillator 2, gain 3, filter 1 | -27.8 | -17.4 |
| Acoustic Guitar | 1.19 | oscillator 1, buffer 1, gain 3, filter 2 | -29.0 | -17.0 |
| Electric Guitar | 1.76 | oscillator 2, buffer 1, gain 3, filter 2 | -30.8 | -16.7 |
| Pluck | 1.29 | oscillator 2, gain 2, filter 1 | -32.6 | -16.6 |
| Synth Bass | 0.99 | oscillator 1, gain 2, filter 1 | -25.5 | -16.6 |
| Strings | 1.93 | oscillator 3, gain 3, filter 1 | -29.7 | -18.8 |
| Brass | 1.77 | oscillator 2, gain 3, filter 1 | -29.9 | -16.3 |
| Woodwind | 2.00 | oscillator 2, buffer 1, gain 4, filter 2 | -24.9 | -18.5 |
| Choir | 2.16 | oscillator 3, gain 3, filter 1 | -29.6 | -19.4 |
| Bass | 0.99 | oscillator 2, gain 2, filter 1 | -29.5 | -19.4 |
| Pad (기준) | 1.00 | oscillator 2, gain 2, filter 1 | -30.5 | -19.1 |
| Lead | 0.66 | oscillator 1, gain 2, filter 1 | -23.3 | -17.1 |

- 엔진은 음마다 중단 게인 하나를 더한다.
- Pad 64음은 4초 분량을 약 0.2~0.27초에 렌더링했다. 비율은 실행마다 0.6쯤까지 흔들렸고, 새 악기는 모두 3배 미만이었다.
- Bass, Pad, Lead에도 릴리스 게인이 생겨 음마다 gain이 둘이다. 표의 비율은 이 상태의 Pad가 기준이다.
- Choir는 두 발진기를 모두 비브라토로 흔들 때 2.5~3.1배였고, 첫 발진기만 흔들어 약 2배가 되었다.
- 음높이 오차는 음 36 이상에서 7 cent 안이었다. 음 21은 Choir 18 cent(기본음 부분음), Synth Bass 7 cent였다.
