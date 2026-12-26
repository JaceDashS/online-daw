import type { Track } from '../../types/project';
import { resolveInstrument } from '../audio/instruments';
import { readMidiPrograms } from './channelSetup';
import { GM_PROGRAM_NAMES } from './gmProgramNames';

const DRUM_CHANNEL = 9;

/** 불러온 음색이 우리 악기와 다르게 들릴 수 있다는 것을 알리는 툴팁. 음색이 없으면 undefined. */
export function describeMidiProgram(track: Track): string | undefined {
  const names = [...new Set([...readMidiPrograms(track).values()].map(({ channel, program }) =>
    channel === DRUM_CHANNEL ? `drum kit ${program + 1}` : GM_PROGRAM_NAMES[program]))];
  if (!names.length) return undefined;
  const label = resolveInstrument(track.instrument)?.label ?? track.instrument;
  return `MIDI: ${names.join(', ')}. Plays as ${label} here; the MIDI file keeps the original.`;
}
