import type { MidiEvent, SmfTrack } from './smfTypes';

const DRUM_CHANNEL = 9;
const programs = new Map([['piano', 0], ['bass', 33], ['lead', 80], ['pad', 89]]);
const melodicChannels = Array.from({ length: 16 }, (_, i) => i).filter(ch => ch !== DRUM_CHANNEL);
type Route = { source: number; target: number; program?: number; controls: boolean; pitches: Set<number> };

function compatible(a: Route, b: Route) {
  return a.program === b.program && !a.controls && !b.controls && [...a.pitches].every(p => !b.pitches.has(p));
}

/** MIDI channels share state across MTrk chunks. Allocate once across all exported lanes. */
export interface ExportLane { instrument: string; track: SmfTrack; preserveDrumChannel: boolean }

export function applyGmExportRouting(lanes: ExportLane[]): void {
  const routesByLane = lanes.map(({ instrument, track, preserveDrumChannel }) => {
    const routes = new Map<number, Route>();
    for (const event of track.events) {
      if (event.channel === undefined) continue;
      const source = event.channel;
      let route = routes.get(source);
      if (!route) {
        const percussion = instrument === 'drum' || (preserveDrumChannel && source === DRUM_CHANNEL);
        route = { source, target: percussion ? DRUM_CHANNEL : -1, program: percussion ? undefined : programs.get(instrument),
          controls: false, pitches: new Set() };
        routes.set(source, route);
      }
      if (event.type === 'ControlChange') route.controls = true;
      if (event.note !== undefined) route.pitches.add(event.note);
    }
    return routes;
  });
  const owners = new Map<number, Route[]>();
  const conflicts: Route[] = [];
  for (const routes of routesByLane) {
    for (const route of routes.values()) {
      if (route.target === DRUM_CHANNEL) continue;
      const existing = owners.get(route.source) ?? [];
      if (route.source !== DRUM_CHANNEL && existing.every(owner => compatible(owner, route))) {
        route.target = route.source;
        existing.push(route);
        owners.set(route.target, existing);
      } else conflicts.push(route);
    }
  }
  // Reserve all nonconflicting explicit routes before assigning spare channels.
  for (const route of conflicts) {
    const spare = melodicChannels.find(ch => !owners.has(ch));
    route.target = spare ?? route.source;
    if (spare === undefined) console.warn(`[MIDI export] No free GM channel; keeping source channel ${route.source + 1}.`);
    else owners.set(spare, [route]);
  }
  lanes.forEach(({ track }, i) => {
    const routes = routesByLane[i];
    for (const event of track.events) {
      if (event.channel !== undefined) event.channel = routes.get(event.channel)!.target;
    }
    const messages: MidiEvent[] = [];
    const initialized = new Set<number>();
    for (const { target, program } of routes.values()) {
      if (target !== DRUM_CHANNEL && program !== undefined && !initialized.has(target)) {
        messages.push({ type: 'ProgramChange', deltaTime: 0, channel: target, program });
        initialized.add(target);
      }
    }
    // Preserve metadata-first ordering and delta times even when the first note starts after zero.
    const position = track.events[0]?.metaType === 'TrackName' ? 1 : 0;
    track.events.splice(position, 0, ...messages);
  });
}
