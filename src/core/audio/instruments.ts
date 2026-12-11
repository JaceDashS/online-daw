/** Instrument IDs are stored in projects; labels are for the track selector. */
export const INSTRUMENTS = [
  { id: 'piano', label: 'Piano', kind: 'sample' },
  { id: 'drum', label: 'Drum', kind: 'sample' },
  { id: 'bass', label: 'Bass', kind: 'synth' },
  { id: 'pad', label: 'Pad', kind: 'synth' },
  { id: 'lead', label: 'Lead', kind: 'synth' },
] as const;

type Instrument = typeof INSTRUMENTS[number];
export type SynthId = Extract<Instrument, { kind: 'synth' }>['id'];

/** Unknown IDs can still occur in saved or shared projects. */
export function getInstrument(id: string): Instrument | undefined {
  return INSTRUMENTS.find(instrument => instrument.id === id);
}

/** Whether the playback scheduler supports this project instrument ID. */
export function isPlayableInstrument(id: string): boolean {
  return getInstrument(id) !== undefined;
}
