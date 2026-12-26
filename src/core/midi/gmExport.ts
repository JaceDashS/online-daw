import type { MidiEvent, SmfTrack } from './smfTypes';
import type { ChannelSetup } from './channelSetup';

const DRUM_CHANNEL = 9;
const programs = new Map([['piano', 0], ['bass', 33], ['lead', 80], ['pad', 89]]);
const melodicChannels = Array.from({ length: 16 }, (_, i) => i).filter(ch => ch !== DRUM_CHANNEL);
type Route = { source: number; target: number; setup: ChannelSetup; key: string; controls: boolean; pitches: Set<number> };

function compatible(a: Route, b: Route) {
  return a.key === b.key && !a.controls && !b.controls && [...a.pitches].every(p => !b.pitches.has(p));
}

/** MIDI channels share state across MTrk chunks. Allocate once across all exported lanes. */
export interface ExportLane {
  instrument: string;
  track: SmfTrack;
  preserveDrumChannel: boolean;
  /** 원래 채널의 음색과 믹스입니다. 음색이 없으면 악기의 기본 program을 씁니다. */
  setup: (channel: number, hasNotes: boolean) => ChannelSetup;
}

export function applyGmExportRouting(lanes: ExportLane[]): void {
  const routesByLane = lanes.map(({ instrument, track, preserveDrumChannel, setup }) => {
    const sounding = new Set(track.events.filter(event => event.type === 'NoteOn').map(event => event.channel));
    const routes = new Map<number, Route>();
    for (const event of track.events) {
      if (event.channel === undefined) continue;
      const source = event.channel;
      let route = routes.get(source);
      if (!route) {
        const percussion = instrument === 'drum' || (preserveDrumChannel && source === DRUM_CHANNEL);
        const stored = setup(source, sounding.has(source));
        const channelSetup = { ...stored, program: stored.program ?? (percussion ? undefined : programs.get(instrument)) };
        route = { source, target: percussion ? DRUM_CHANNEL : -1, setup: channelSetup, key: JSON.stringify(channelSetup),
          controls: false, pitches: new Set() };
        routes.set(source, route);
      }
      if (event.type === 'ControlChange' || event.type === 'PitchBend') route.controls = true;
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
    // 한 대상 채널에 여러 원래 채널이 모이면, 음색이 있는 설정을 우선해 한 번만 씁니다.
    const targets = new Map<number, ChannelSetup>();
    for (const { target, setup } of routes.values()) {
      const existing = targets.get(target);
      targets.set(target, existing ? { ...setup, ...existing, program: existing.program ?? setup.program } : setup);
    }
    const messages: MidiEvent[] = [];
    for (const [channel, { program, bankMsb, bankLsb, volume, pan }] of targets) {
      const control = (controller: number, value: number | undefined) => {
        if (value !== undefined) messages.push({ type: 'ControlChange', deltaTime: 0, channel, controller, value });
      };
      // Bank Select는 뒤따르는 Program Change에 적용되므로 먼저 씁니다.
      control(0, bankMsb);
      control(32, bankLsb);
      if (program !== undefined) messages.push({ type: 'ProgramChange', deltaTime: 0, channel, program });
      control(7, volume);
      control(10, pan);
    }
    // Preserve metadata-first ordering and delta times even when the first note starts after zero.
    const position = track.events[0]?.metaType === 'TrackName' ? 1 : 0;
    track.events.splice(position, 0, ...messages);
  });
}
