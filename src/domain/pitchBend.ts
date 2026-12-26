/**
 * 파트에 보관한 피치 벤드를 읽고, 편집에 맞춰 옮기고, 재생할 음정 변화를 계산합니다.
 */
import type { MidiControlChange, MidiPart, MidiPitchBend } from '../types/project';

export const PITCH_BEND_CENTER = 8192;
const DEFAULT_RANGE_SEMITONES = 2;

const inRange = (value: unknown, max: number) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;

/** 손상되었거나 알 수 없는 값은 버립니다. */
export function readPitchBends(part: Pick<MidiPart, 'pitchBends'>): MidiPitchBend[] {
  if (!Array.isArray(part.pitchBends)) return [];
  return part.pitchBends.filter(bend => bend && Number.isFinite(bend.tick) && inRange(bend.value, 0x3fff)
    && (bend.channel === undefined || inRange(bend.channel, 15)));
}

/** 편집으로 파트 내부 위치가 바뀔 때 씁니다. 남는 것이 없으면 undefined입니다. */
export function mapPitchBendTicks(part: Pick<MidiPart, 'pitchBends'>, tick: (tick: number) => number): MidiPitchBend[] | undefined {
  const bends = readPitchBends(part).map(bend => ({ ...bend, tick: tick(bend.tick) }));
  return bends.length ? bends : undefined;
}

export interface BendPoint { tick: number; cents: number }

/**
 * 한 트랙·채널의 벤드와 RPN 0(벤드 범위)을 절대 tick 순서의 음정 곡선으로 만듭니다.
 * 같은 tick의 값은 주어진 순서를 따릅니다.
 */
export function buildBendCurve(bends: MidiPitchBend[], controls: MidiControlChange[]): BendPoint[] {
  if (!bends.length) return [];
  const events = [
    ...controls.map(cc => ({ tick: cc.tick, cc, bend: undefined as MidiPitchBend | undefined })),
    ...bends.map(bend => ({ tick: bend.tick, cc: undefined as MidiControlChange | undefined, bend })),
  ].sort((a, b) => a.tick - b.tick);
  let value = PITCH_BEND_CENTER;
  let semitones = DEFAULT_RANGE_SEMITONES;
  let cents = 0;
  let rpnMsb = 127;
  let rpnLsb = 127;
  const curve: BendPoint[] = [];
  for (const { tick, cc, bend } of events) {
    if (bend) value = bend.value;
    else if (cc!.controller === 101) rpnMsb = cc!.value;
    else if (cc!.controller === 100) rpnLsb = cc!.value;
    // NRPN을 고르면 이어지는 Data Entry는 벤드 범위가 아닙니다.
    else if (cc!.controller === 99 || cc!.controller === 98) rpnMsb = rpnLsb = 127;
    else if (rpnMsb === 0 && rpnLsb === 0 && cc!.controller === 6) semitones = cc!.value;
    else if (rpnMsb === 0 && rpnLsb === 0 && cc!.controller === 38) cents = cc!.value;
    else continue;
    curve.push({ tick, cents: (value - PITCH_BEND_CENTER) / PITCH_BEND_CENTER * (semitones * 100 + cents) });
  }
  return curve;
}
