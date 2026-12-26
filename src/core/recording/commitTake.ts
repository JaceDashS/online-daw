/**
 * 녹음 결과를 프로젝트에 넣습니다. 실행 취소 한 단계이고, 방에는 변경 메시지 하나가 갑니다.
 */
import type { MidiControlChange, MidiNote, MidiPart } from '../../types/project';
import type { PedalRange, TakeResult } from './noteTake';
import { findMidiPartById, findMidiPartsByTrackId, findTrackById, getProject } from '../../store/projectState';
import { addMidiPart, updateMidiPart } from '../../store/midiPartActions';
import { addPartLevelHistoryEntry, flushPendingHistory, type EditAction } from '../../store/history/partHistory';
import { getMidiPartHistory, rebaseNoteHistory } from '../../store/history/noteHistory';
import { sameNote } from '../../store/history/replayNotes';
import { getMeasureTicks } from '../../domain/songRange';
import { mapPitchBendTicks } from '../../domain/pitchBend';

const isSustain = (event: MidiControlChange, channel: number) =>
  event.controller === 64 && (event.channel ?? 0) === channel;

function sustainOnAt(events: MidiControlChange[], channel: number, accepts: (tick: number) => boolean): boolean {
  let last: MidiControlChange | null = null;
  for (const event of events) {
    if (isSustain(event, channel) && accepts(event.tick) && (!last || event.tick >= last.tick)) last = event;
  }
  return (last?.value ?? 0) >= 64;
}

/** 새로 밟은 구간을 이미 있는 CC64와 합칩니다. 겹치는 구간은 하나의 누름이 됩니다. */
export function mergePedals(existing: MidiControlChange[], pedals: PedalRange[]): MidiControlChange[] {
  const ranges: PedalRange[] = [];
  for (const range of [...pedals].sort((a, b) => a.channel - b.channel || a.startTick - b.startTick)) {
    const last = ranges[ranges.length - 1];
    if (last && last.channel === range.channel && range.startTick <= last.endTick) {
      last.endTick = Math.max(last.endTick, range.endTick);
    } else ranges.push({ ...range });
  }
  let events = existing;
  for (const { channel, value, startTick, endTick } of ranges) {
    const onBefore = sustainOnAt(events, channel, tick => tick < startTick);
    const onAfter = sustainOnAt(events, channel, tick => tick <= endTick);
    events = events.filter(event => !isSustain(event, channel) || event.tick < startTick || event.tick > endTick);
    if (!onBefore) events.push({ tick: startTick, controller: 64, value, channel });
    if (!onAfter) events.push({ tick: endTick, controller: 64, value: 0, channel });
  }
  return [...events].sort((a, b) => a.tick - b.tick);
}

const sameEvent = (a: MidiControlChange, b: MidiControlChange) =>
  a.tick === b.tick && a.controller === b.controller && a.value === b.value && (a.channel ?? 0) === (b.channel ?? 0);

/** `items`에서 `targets`와 같은 값을 하나씩 뺍니다. */
function without<T>(items: T[], targets: T[], same: (a: T, b: T) => boolean): T[] {
  const rest = [...items];
  for (const target of targets) {
    const index = rest.findIndex(item => same(item, target));
    if (index >= 0) rest.splice(index, 1);
  }
  return rest;
}

interface Geometry { startTick: number; durationTicks: number }
interface TakeData {
  trackId: string;
  partId: string;
  /** 모두 녹음 뒤의 파트 시작을 기준으로 한 값 */
  notes: MidiNote[];
  addedEvents: MidiControlChange[];
  removedEvents: MidiControlChange[];
  before: Geometry;
  after: Geometry;
  /** 되돌리면서 파트의 시작과 길이도 되돌렸는가 */
  shrunk: boolean;
}

const shiftNotes = (notes: MidiNote[], delta: number) =>
  delta ? notes.map(note => ({ ...note, startTick: note.startTick + delta })) : notes;
const shiftEvents = (events: MidiControlChange[], delta: number) =>
  delta ? events.map(event => ({ ...event, tick: event.tick + delta })) : events;

function write(partId: string, geometry: Geometry, notes: MidiNote[], events: MidiControlChange[] | undefined, delta: number): void {
  rebaseNoteHistory(partId, delta);
  // 녹음이 파트 시작을 앞당기면 이미 있는 벤드도 같은 곡 위치에 남깁니다.
  const part = findMidiPartById(partId);
  const bends = delta && part?.pitchBends ? mapPitchBendTicks(part, tick => tick + delta) : undefined;
  updateMidiPart(partId, { ...geometry, notes, ...(events && { controlChanges: events }), ...(bends && { pitchBends: bends }) }, true);
}

function takeAction(data: TakeData, partId: string): EditAction {
  return {
    type: 'edit',
    data,
    canApply: () => !!findMidiPartById(partId),
    apply: undo => {
      const part = findMidiPartById(partId)!;
      const from = undo ? data.after : data.before;
      const to = undo ? data.before : data.after;
      // 그 뒤에 파트를 옮기거나 늘였으면 지금의 시작과 길이를 둔다.
      const resize = undo
        ? part.startTick === from.startTick && part.durationTicks === from.durationTicks
        : data.shrunk;
      const delta = resize ? from.startTick - to.startTick : 0;
      let notes = part.notes;
      let events = part.controlChanges;
      const eventsChange = data.addedEvents.length > 0 || data.removedEvents.length > 0;
      if (undo) {
        notes = shiftNotes(without(notes, data.notes, sameNote), delta);
        if (eventsChange) {
          events = shiftEvents([...without(events ?? [], data.addedEvents, sameEvent), ...data.removedEvents]
            .sort((a, b) => a.tick - b.tick), delta);
        }
        data.shrunk = resize;
      } else {
        notes = [...shiftNotes(notes, delta), ...data.notes];
        if (eventsChange) {
          events = [...without(shiftEvents(events ?? [], delta), data.removedEvents, sameEvent), ...data.addedEvents]
            .sort((a, b) => a.tick - b.tick);
        }
      }
      write(partId, resize ? to : { startTick: part.startTick, durationTicks: part.durationTicks }, notes,
        eventsChange ? events : undefined, delta);
    },
  };
}

/**
 * @param startTick 녹음을 시작한 위치. 이 위치를 품은 파트가 있으면 거기에 더합니다.
 * @returns 노트를 넣은 파트 ID. 노트가 없거나 트랙이 사라졌으면 null이며 아무것도 바꾸지 않습니다.
 */
export function commitTake(trackId: string, startTick: number, take: TakeResult): string | null {
  if (!take.notes.length || !findTrackById(trackId)) return null;
  flushPendingHistory();
  const measure = getMeasureTicks(getProject());
  const ticks = [
    ...take.notes.flatMap(note => [note.startTick, note.startTick + note.durationTicks]),
    ...take.pedals.flatMap(range => [range.startTick, range.endTick]),
  ];
  const minTick = ticks.reduce((a, b) => Math.min(a, b));
  const maxTick = ticks.reduce((a, b) => Math.max(a, b));
  const floorBar = (tick: number) => Math.floor(tick / measure) * measure;
  const ceilBar = (tick: number) => Math.ceil(tick / measure) * measure;
  const relative = (origin: number) => ({
    notes: take.notes.map(note => ({ ...note, startTick: note.startTick - origin })),
    pedals: take.pedals.map(range => ({ ...range, startTick: range.startTick - origin, endTick: range.endTick - origin })),
  });

  const target = findMidiPartsByTrackId(trackId)
    .find(part => part.startTick <= startTick && startTick < part.startTick + part.durationTicks);
  if (!target) {
    const start = floorBar(minTick);
    const { notes, pedals } = relative(start);
    const part: MidiPart = {
      id: `part-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      trackId, startTick: start, durationTicks: Math.max(measure, ceilBar(maxTick) - start), notes,
    };
    if (pedals.length) part.controlChanges = mergePedals([], pedals);
    addMidiPart(part);
    return part.id;
  }

  const before = { startTick: target.startTick, durationTicks: target.durationTicks };
  const end = before.startTick + before.durationTicks;
  const start = minTick < before.startTick ? floorBar(minTick) : before.startTick;
  const after = { startTick: start, durationTicks: (maxTick > end ? ceilBar(maxTick) : end) - start };
  const delta = before.startTick - start;
  const { notes, pedals } = relative(start);
  const oldEvents = shiftEvents(target.controlChanges ?? [], delta);
  const events = pedals.length ? mergePedals(oldEvents, pedals) : oldEvents;
  const data: TakeData = {
    trackId, partId: target.id, notes, before, after, shrunk: false,
    addedEvents: events.filter(event => !oldEvents.includes(event)),
    removedEvents: oldEvents.filter(event => !events.includes(event)),
  };
  write(target.id, after, [...shiftNotes(target.notes, delta), ...notes],
    pedals.length || (delta && target.controlChanges) ? events : undefined, delta);
  const action = takeAction(data, target.id);
  // 피아노 롤에서 누른 Ctrl+Z도 이 녹음을 먼저 되돌리도록 당시의 노트 기록 위치를 남긴다.
  action.editorPart = { partId: target.id, noteDepth: getMidiPartHistory(target.id).undoStack.length };
  addPartLevelHistoryEntry(action);
  return target.id;
}
