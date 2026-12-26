/**
 * 사용자가 직접 한 트랙·템포·믹서 편집을 파트 히스토리와 같은 순서에 기록한다.
 * 파티타임, 로드 시 정규화, 협업 상대의 변경은 원래 액션을 그대로 쓰므로 기록되지 않는다.
 * 뮤트와 솔로는 듣는 방법이라서 기록하지 않는다.
 */

import type { AudioClip, Effect, MidiPart, Track } from '../../types/project';
import { dropAudioClip, findAudioClip, getAudioClips, isOnAudioTrack, putAudioClip } from './audioClipActions';
import { getProject, findTrackById, findMidiPartById, findMidiPartsByTrackId } from '../projectState';
import { addTrack, removeTrack, updateTrack } from './trackActions';
import { addMidiPart, removeMidiPart } from '../midiPartActions';
import {
  applyTimeSignatureChange, setMasterEffects, updateBpm, updateMasterPan, updateMasterVolume, updateTimeSignature,
} from '../projectActions';
import {
  addPartLevelHistoryEntry, flushPendingHistory, getPartLevelHistory, remapHistoryTrackId,
  type EditAction, type MidiPartLevelAction,
} from '../history/partHistory';
import { getBpm, getTimeSignature } from '../../utils/midiTickUtils';

// ---------------------------------------------------------------------------
// ジェスチャー単位のまとめ
// ---------------------------------------------------------------------------

/** 휠과 키 입력은 이 간격 안에 이어지면 한 번의 조작이다. */
const GESTURE_IDLE_MS = 1000;
let gesture = 0;
let pointerHeld = false;
let last: { entry: MidiPartLevelAction; key: string; gesture: number; at: number } | null = null;

/** 누르기와 떼기는 앞선 조작을 끝낸다. 누르고 있는 동안은 시간이 걸려도 한 조작이다. */
export function setEditPointer(held: boolean): void {
  gesture++;
  pointerHeld = held;
}

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('pointerdown', () => setEditPointer(true), true);
  for (const type of ['pointerup', 'pointercancel', 'blur']) {
    window.addEventListener(type, event => {
      // 슬라이더의 blur는 창의 blur가 아니다.
      if (type !== 'blur' || event.target === window) setEditPointer(false);
    }, true);
  }
}

/** 직전 기록이 같은 값을 바꾸는 같은 조작이면 돌려준다. */
function ongoing(key: string): MidiPartLevelAction | null {
  const { undoStack, redoStack } = getPartLevelHistory();
  if (!last || last.key !== key || redoStack.length || undoStack[undoStack.length - 1] !== last.entry) return null;
  if (last.gesture !== gesture || (!pointerHeld && Date.now() - last.at >= GESTURE_IDLE_MS)) return null;
  return last.entry;
}

function remember(entry: MidiPartLevelAction, key: string): void {
  last = { entry, key, gesture, at: Date.now() };
}

function push(entry: MidiPartLevelAction, key?: string): void {
  addPartLevelHistoryEntry(entry);
  if (key) remember(entry, key);
  else last = null;
}

// ---------------------------------------------------------------------------
// 値の編集
// ---------------------------------------------------------------------------

type Field = 'volume' | 'pan' | 'name' | 'instrument' | 'effects' | 'bpm';
/** 악기를 고르면 불러온 음색이 함께 버려지므로, 되돌릴 수 있게 둘을 한 값으로 기록합니다. */
type InstrumentValue = Pick<Track, 'instrument' | 'midiProgram'>;
type Value = number | string | Effect[] | InstrumentValue | undefined;
/** trackId가 null이면 마스터(또는 프로젝트 전체)이다. */
interface ValueData { trackId: string | null; field: Field; from: Value; to: Value }

function read({ trackId, field }: Pick<ValueData, 'trackId' | 'field'>): Value {
  const project = getProject();
  if (field === 'bpm') return getBpm(project);
  if (trackId === null) {
    if (field === 'volume') return project.masterVolume ?? 1;
    if (field === 'pan') return project.masterPan ?? 0;
    return structuredClone(project.masterEffects ?? []);
  }
  const track = findTrackById(trackId);
  if (track && field === 'instrument') {
    return structuredClone({ instrument: track.instrument, midiProgram: track.midiProgram });
  }
  return track && structuredClone(track[field as keyof Track] as Value);
}

function write({ trackId, field }: ValueData, value: Value): void {
  if (field === 'bpm') updateBpm(value as number);
  else if (field === 'instrument') updateTrack(trackId!, structuredClone(value as InstrumentValue));
  else if (trackId !== null) updateTrack(trackId, { [field]: structuredClone(value) });
  else if (field === 'volume') updateMasterVolume(value as number);
  else if (field === 'pan') updateMasterPan(value as number);
  else setMasterEffects(structuredClone(value as Effect[]));
}

function sameValue(a: Value, b: Value): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6;
  return JSON.stringify(a) === JSON.stringify(b);
}

function valueAction(data: ValueData): EditAction {
  return {
    type: 'edit',
    data,
    // 그 뒤에 협업 상대가 바꾼 값은 덮어쓰지 않는다.
    canApply: undo => (data.trackId === null || !!findTrackById(data.trackId))
      && sameValue(read(data), undo ? data.to : data.from),
    apply: undo => {
      last = null;
      write(data, undo ? data.from : data.to);
    },
  };
}

/** `mutate`로 값을 바꾸고 바뀐 만큼을 기록한다. `gestureKey`가 있으면 이어지는 변경을 합친다. */
function record(trackId: string | null, field: Field, mutate: () => void, gestureKey?: string | ((from: Value, to: Value) => string | undefined)): void {
  flushPendingHistory();
  const from = read({ trackId, field });
  mutate();
  const to = read({ trackId, field });
  if (sameValue(from, to)) return;
  const suffix = typeof gestureKey === 'function' ? gestureKey(from, to) : gestureKey;
  const key = suffix === undefined ? undefined : `${trackId}:${field}:${suffix}`;
  const previous = key ? ongoing(key) : null;
  if (previous?.type !== 'edit') {
    push(valueAction({ trackId, field, from, to }), key);
    return;
  }
  const data = previous.data as ValueData;
  data.to = to;
  // 되돌아온 끌기는 남길 것이 없다.
  if (sameValue(data.from, data.to)) getPartLevelHistory().undoStack.pop();
  else remember(previous, key!);
}

export function editTrack(trackId: string, updates: Partial<Pick<Track, 'volume' | 'pan' | 'name' | 'instrument'>>): void {
  for (const field of ['volume', 'pan', 'name', 'instrument'] as const) {
    if (updates[field] !== undefined) record(trackId, field, () => updateTrack(trackId, { [field]: updates[field] }), '');
  }
}

export const editMasterVolume = (volume: number): void => record(null, 'volume', () => updateMasterVolume(volume), '');
export const editMasterPan = (pan: number): void => record(null, 'pan', () => updateMasterPan(pan), '');
export const editBpm = (bpm: number): void => record(null, 'bpm', () => updateBpm(bpm), '');

/**
 * 이펙터 목록의 편집 하나를 기록한다. `trackId`가 null이면 마스터이다.
 * 노브처럼 같은 파라미터만 이어서 바꾸면 합치고, 추가·삭제·순서·종류·켜기는 각각 한 단계이다.
 */
export function editEffects(trackId: string | null, mutate: () => void): void {
  record(trackId, 'effects', mutate, (from, to) => {
    const before = from as Effect[] ?? [];
    const after = to as Effect[] ?? [];
    if (before.length !== after.length) return undefined;
    const changed: string[] = [];
    for (let i = 0; i < before.length; i++) {
      if (before[i].type !== after[i].type || before[i].enabled !== after[i].enabled) return undefined;
      const params = before[i].params as Record<string, unknown>;
      const next = after[i].params as Record<string, unknown>;
      for (const name of Object.keys({ ...params, ...next })) {
        if (params[name] !== next[name]) changed.push(`${i}.${name}`);
      }
    }
    return changed.join();
  });
}

/** 박자는 파트를 함께 옮기므로 자체 기록을 쓴다. 이어진 변경은 처음 값에서 다시 계산한다. */
export function editTimeSignature(next: [number, number]): void {
  const { undoStack } = getPartLevelHistory();
  const previous = ongoing('meter');
  if (previous?.type === 'timeSignature') {
    applyTimeSignatureChange(previous, true);
    undoStack.pop();
  }
  const [num, den] = getTimeSignature(getProject());
  updateTimeSignature(next);
  const top = undoStack[undoStack.length - 1];
  if ((num !== next[0] || den !== next[1]) && top?.type === 'timeSignature') remember(top, 'meter');
}

// ---------------------------------------------------------------------------
// オーディオクリップ
// ---------------------------------------------------------------------------

/** `before`가 null이면 추가, `after`가 null이면 삭제이다. */
export interface ClipChange { before: AudioClip | null; after: AudioClip | null }

const CLIP_FIELDS = [
  'trackId', 'startTick', 'offsetSeconds', 'durationSeconds', 'gain', 'fadeInSeconds', 'fadeOutSeconds',
] as const;

const changesClip = ({ before, after }: ClipChange) =>
  !before || !after ? before !== after : CLIP_FIELDS.some(field => before[field] !== after[field]);

function clipChangeApplies({ before, after }: ClipChange, undo: boolean): boolean {
  const from = undo ? after : before;
  const to = undo ? before : after;
  if (!from) return !findAudioClip(to!.id) && isOnAudioTrack(to!.trackId);
  const live = findAudioClip(from.id);
  if (!live) return false;
  // 그 뒤에 협업 상대가 바꾼 값은 덮어쓰지 않는다.
  return !to || (isOnAudioTrack(to.trackId)
    && CLIP_FIELDS.every(field => from[field] === to[field] || live[field] === from[field]));
}

function applyClipChange({ before, after }: ClipChange, undo: boolean): void {
  const from = undo ? after : before;
  const to = undo ? before : after;
  if (!to) {
    // 되살릴 때에는 지우기 직전의 내용을 써야 한다.
    Object.assign(from!, findAudioClip(from!.id));
    dropAudioClip(from!.id);
  } else if (!from) {
    putAudioClip(to);
  } else {
    const next = { ...findAudioClip(from.id)! };
    for (const field of CLIP_FIELDS) {
      if (from[field] !== to[field]) Object.assign(next, { [field]: to[field] });
    }
    putAudioClip(next);
  }
}

function clipAction(data: { changes: ClipChange[] }): EditAction {
  return {
    type: 'edit',
    data,
    canApply: undo => data.changes.every(change => clipChangeApplies(change, undo)),
    apply: undo => {
      last = null;
      const changes = undo ? [...data.changes].reverse() : data.changes;
      changes.forEach(change => applyClipChange(change, undo));
    },
  };
}

/**
 * 조각 편집 하나를 적용하고 기록한다. `gestureKey`가 있으면 같은 조각에 이어지는 변경을 합친다.
 * @returns 바뀐 것이 있으면 true
 */
export function editAudioClips(changes: ClipChange[], gestureKey?: string): boolean {
  const wanted = structuredClone(changes.filter(changesClip))
    .filter(change => clipChangeApplies(change, false));
  if (!wanted.length) return false;
  flushPendingHistory();
  const ids = wanted.map(change => (change.after ?? change.before)!.id).join();
  const key = gestureKey === undefined ? undefined : `clips:${ids}:${gestureKey}`;
  const previous = key ? ongoing(key) : null;
  wanted.forEach(change => applyClipChange(change, false));
  if (previous?.type !== 'edit') {
    push(clipAction({ changes: wanted }), key);
    return true;
  }
  const data = previous.data as { changes: ClipChange[] };
  data.changes.forEach((change, index) => { change.after = wanted[index].after; });
  // 되돌아온 조작은 남길 것이 없다.
  if (!data.changes.some(changesClip)) getPartLevelHistory().undoStack.pop();
  else remember(previous, key!);
  return true;
}

// ---------------------------------------------------------------------------
// トラックの追加と削除
// ---------------------------------------------------------------------------

interface TrackSetData {
  /** 이 편집이 만들거나 없애는 트랙. 빠져 있는 동안에는 `track`에 내용을 보관한다. */
  tracks: Array<{ trackId: string; track?: Track; index: number }>;
  partIds: string[];
  parts: MidiPart[];
  clipIds: string[];
  clips: AudioClip[];
}

/** 트랙과 파트를 내용을 보관한 뒤 없앤다. */
function takeOut(data: TrackSetData): void {
  const { tracks } = getProject();
  for (const item of data.tracks) {
    item.index = tracks.findIndex(track => track.id === item.trackId);
    item.track = structuredClone(tracks[item.index]);
  }
  // 뒤에서부터 넣고 빼야 앞의 자리가 그대로이다.
  data.tracks.sort((a, b) => a.index - b.index);
  data.parts = data.partIds.flatMap(id => {
    const part = findMidiPartById(id);
    return part ? [structuredClone(part)] : [];
  });
  data.clips = data.clipIds.flatMap(id => {
    const clip = findAudioClip(id);
    return clip ? [{ ...clip }] : [];
  });
  data.parts.forEach(part => removeMidiPart(part.id, true));
  data.clips.forEach(clip => dropAudioClip(clip.id));
  data.tracks.forEach(item => removeTrack(item.trackId));
}

/**
 * 보관한 트랙과 파트를 다시 만든다. 협업 상대는 삭제한 트랙 ID를 다시 받지 않으므로
 * 새 ID를 쓰고, 남은 기록도 새 ID로 바꾼다.
 */
function putBack(data: TrackSetData): void {
  for (const item of data.tracks) {
    const id = `track-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    remapHistoryTrackId(item.trackId, id, data);
    item.trackId = id;
    const track = structuredClone(item.track!);
    const hasSolo = getProject().tracks.some(other => other.solo);
    addTrack({
      ...track, id, solo: false, previousMute: undefined,
      mute: track.solo ? track.previousMute ?? track.mute : track.mute,
      mutedBySolo: hasSolo,
    }, 'peer', Math.min(item.index, getProject().tracks.length));
  }
  data.parts.forEach(part => addMidiPart(structuredClone(part), true));
  data.clips.forEach(putAudioClip);
}

/** `removes`가 true이면 삭제 기록이고, false이면 추가 기록이다. */
function trackSetAction(data: TrackSetData, removes: boolean): EditAction {
  const taking = (undo: boolean) => removes !== undo;
  return {
    type: 'edit',
    data,
    canApply: undo => {
      if (!taking(undo)) {
        return data.parts.every(part => !findMidiPartById(part.id)
          && (data.tracks.some(item => item.trackId === part.trackId) || !!findTrackById(part.trackId)))
          && data.clips.every(clip => !findAudioClip(clip.id)
            && (data.tracks.some(item => item.trackId === clip.trackId) || isOnAudioTrack(clip.trackId)));
      }
      if (!data.tracks.every(item => findTrackById(item.trackId))) return false;
      // 추가를 되돌릴 때, 기록에 없는 파트(상대가 만든 것)가 있는 트랙은 지우지 않는다.
      return removes || data.tracks.every(item => findMidiPartsByTrackId(item.trackId)
        .every(part => data.partIds.includes(part.id))
        && getAudioClips().every(clip => clip.trackId !== item.trackId || data.clipIds.includes(clip.id)));
    },
    apply: undo => {
      last = null;
      if (taking(undo)) takeOut(data);
      else putBack(data);
    },
  };
}

export function removeTrackByUser(trackId: string): void {
  if (!findTrackById(trackId)) return;
  flushPendingHistory();
  const data: TrackSetData = {
    tracks: [{ trackId, index: 0 }],
    partIds: findMidiPartsByTrackId(trackId).map(part => part.id),
    parts: [],
    clipIds: getAudioClips().filter(clip => clip.trackId === trackId).map(clip => clip.id),
    clips: [],
  };
  takeOut(data);
  push(trackSetAction(data, true));
}

/**
 * 트랙과 파트, 오디오 조각을 함께 추가하고 한 단계로 기록한다. 파트는 기존 트랙에 놓일 수도 있다.
 * @throws {Error} 트랙 수 제한을 넘을 때. 그때까지 추가한 것은 기록한다.
 */
export function addTracksByUser(tracks: Track[], parts: MidiPart[] = [], clips: AudioClip[] = []): void {
  flushPendingHistory();
  const data: TrackSetData = { tracks: [], partIds: [], parts: [], clipIds: [], clips: [] };
  try {
    for (const track of tracks) {
      if (findTrackById(track.id)) continue;
      addTrack(track);
      data.tracks.push({ trackId: track.id, index: 0 });
    }
    for (const part of parts) {
      addMidiPart(part, true);
      data.partIds.push(part.id);
    }
    for (const clip of clips) {
      putAudioClip(clip);
      data.clipIds.push(clip.id);
    }
  } finally {
    if (data.tracks.length || data.partIds.length || data.clipIds.length) push(trackSetAction(data, false));
  }
}
