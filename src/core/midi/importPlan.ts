import { getPpqn } from '../../domain/timing/timingUtils';
import { mapPitchBendTicks } from '../../domain/pitchBend';
import type { Project, Track } from '../../types/project';

export const MAX_TRACKS = 10;

/** Keep only the chosen tracks and their parts. The tempo map and everything else stay. */
export function selectImportTracks(source: Project, trackIds: ReadonlySet<string>): Project {
  return {
    ...source,
    tracks: source.tracks.filter(track => trackIds.has(track.id)),
    midiParts: source.midiParts.filter(part => trackIds.has(part.trackId)),
  };
}

/** Resolve every destination before the UI applies any store actions. Track numbers are one-based. */
export function planMidiMerge(source: Project, destination: Project, firstTrack: number, flatten: boolean, importId: string) {
  const start = firstTrack - 1;
  const existing = destination.tracks;
  if (!Number.isInteger(start) || start < 0 || start > existing.length || (flatten && !existing[start])) {
    throw new Error('Choose an existing destination or the next available track.');
  }
  if (!flatten && start + source.tracks.length > MAX_TRACKS) throw new Error('The import would exceed the 10-track limit.');
  const srcPpqn = getPpqn(source);
  const dstPpqn = getPpqn(destination);
  if (![srcPpqn, dstPpqn].every(value => Number.isInteger(value) && value > 0)) throw new Error('Invalid MIDI resolution.');
  const scale = (tick: number) => {
    if (!Number.isFinite(tick)) throw new Error('Invalid MIDI tick.');
    return Math.round(tick * dstPpqn / srcPpqn);
  };

  const ids = new Set([...existing, ...destination.midiParts].map(item => item.id));
  let serial = 0;
  function allocate(kind: string) {
    let id: string;
    do { id = `${kind}-${importId}-${serial++}`; } while (ids.has(id));
    ids.add(id);
    return id;
  }
  const tracks: Track[] = [];
  const targetIds = new Map<string, string>();
  source.tracks.forEach((track, index) => {
    if (targetIds.has(track.id)) throw new Error('Duplicate source track ID.');
    let target = existing[flatten ? start : start + index];
    if (!target) {
      target = { ...structuredClone(track), id: allocate('track') };
      tracks.push(target);
    }
    targetIds.set(track.id, target.id);
  });

  const parts = source.midiParts.map(part => {
    const trackId = targetIds.get(part.trackId);
    if (!trackId) throw new Error('MIDI part references a missing track.');
    const startTick = scale(part.startTick);
    const durationTicks = Math.max(part.durationTicks > 0 ? 1 : 0, scale(part.startTick + part.durationTicks) - startTick);
    const notes = part.notes.map(note => {
      const startAbsolute = part.startTick + note.startTick;
      let relative = scale(startAbsolute) - startTick;
      // A positive note just inside the right edge must not round out of the clip.
      if (note.durationTicks > 0 && note.startTick >= 0 && note.startTick < part.durationTicks) {
        relative = Math.min(relative, durationTicks - 1);
      }
      return { ...note, startTick: relative, durationTicks: Math.max(note.durationTicks > 0 ? 1 : 0,
        scale(startAbsolute + note.durationTicks) - startTick - relative) };
    });
    const controlChanges = part.controlChanges?.map(cc => ({ ...cc, tick: scale(part.startTick + cc.tick) - startTick }));
    const pitchBends = mapPitchBendTicks(part, tick => scale(part.startTick + tick) - startTick);
    return { ...part, id: allocate('part'), trackId, startTick, durationTicks, notes, controlChanges,
      ...(pitchBends && { pitchBends }) };
  });
  return { tracks, parts };
}
