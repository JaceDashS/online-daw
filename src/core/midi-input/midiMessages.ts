/** MIDI 입력 메시지 해석. 러닝 스테이터스는 브라우저가 풀어서 주므로 메시지 하나가 완전한 형태입니다. */
export type MidiInputMessage =
  | { type: 'noteOn'; channel: number; note: number; velocity: number }
  | { type: 'noteOff'; channel: number; note: number }
  | { type: 'sustain'; channel: number; value: number };

const SUSTAIN_CONTROLLER = 64;

/** 재생이 지원하지 않는 메시지(피치 벤드, 다른 컨트롤러, 애프터터치, 시스템 메시지)는 null입니다. */
export function parseMidiMessage(data: ArrayLike<number> | null | undefined): MidiInputMessage | null {
  if (!data || data.length < 3) return null;
  const kind = data[0] & 0xf0;
  const channel = data[0] & 0x0f;
  const first = data[1] & 0x7f;
  const second = data[2] & 0x7f;
  if (kind === 0x90 && second > 0) return { type: 'noteOn', channel, note: first, velocity: second };
  // ベロシティ0のノートオンはノートオフ。
  if (kind === 0x80 || kind === 0x90) return { type: 'noteOff', channel, note: first };
  if (kind === 0xb0 && first === SUSTAIN_CONTROLLER) return { type: 'sustain', channel, value: second };
  return null;
}
