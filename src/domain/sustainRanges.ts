import type { MidiControlChange, MidiPart } from '../types/project';

export interface SustainRange {
  startTick: number;
  endTick: number;
  down?: MidiControlChange;
  up?: MidiControlChange;
}

export function readSustainRanges(part: MidiPart): SustainRange[] {
  const ranges: SustainRange[] = [];
  const open = new Map<number, SustainRange>();
  const events = (part.controlChanges ?? []).filter(cc => cc.controller === 64).sort((a, b) => a.tick - b.tick);
  for (const cc of events) {
    const channel = cc.channel ?? 0;
    const active = open.get(channel);
    if (cc.value >= 64 && !active) {
      const range = { startTick: cc.tick, endTick: Math.max(cc.tick, part.durationTicks), down: cc };
      ranges.push(range);
      open.set(channel, range);
    } else if (cc.value < 64 && active) {
      active.endTick = cc.tick;
      active.up = cc;
      open.delete(channel);
    }
  }
  return ranges;
}

/** Patch only edited endpoints; keep original source order, channels and raw CC values. */
export function editSustainRanges(part: MidiPart, previous: SustainRange[], next: SustainRange[], selected?: Set<number> | null) {
  const events = part.controlChanges ?? [];
  const channel = events.find(cc => cc.controller === 64)?.channel ?? 0;
  const patches = new Map<MidiControlChange, MidiControlChange | null>();
  const appended: MidiControlChange[] = [];
  const selectedDown = new Set<MidiControlChange>();
  const retained = new Set(next.map(range => range.down));
  for (const range of previous) {
    if (range.down && !retained.has(range.down)) {
      patches.set(range.down, null);
      if (range.up) patches.set(range.up, null);
    }
  }
  const clamp = (tick: number) => Math.max(0, Math.min(part.durationTicks, Math.round(tick)));
  function endpoint(original: MidiControlChange | undefined, tick: number, value: number, ch: number) {
    if (original && original.tick === tick) return original;
    const event = original ? { ...original, tick: clamp(tick) } : { tick: clamp(tick), channel: ch, controller: 64, value };
    if (original) patches.set(original, event);
    else appended.push(event);
    return event;
  }
  next.forEach((range, index) => {
    const down = endpoint(range.down, range.startTick, 100, channel);
    if (selected?.has(index)) selectedDown.add(down);
    if (range.up || !range.down || range.endTick !== Math.max(range.down.tick, part.durationTicks)) {
      endpoint(range.up, range.endTick, 0, down.channel ?? 0);
    }
  });
  const changes = patches.size || appended.length
    ? events.flatMap(cc => patches.has(cc) ? patches.get(cc) ?? [] : cc).concat(appended)
    : events;
  const indices = new Set<number>();
  readSustainRanges({ ...part, controlChanges: changes }).forEach((range, i) => {
    if (range.down && selectedDown.has(range.down)) indices.add(i);
  });
  return { changes, indices };
}
