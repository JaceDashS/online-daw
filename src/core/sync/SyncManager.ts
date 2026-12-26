/**
 * SyncManager
 * 프로젝트 상태 동기화를 담당합니다.
 * 호스트와 게스트 모두에서 사용됩니다.
 */

import { applyNotePatch, type NoteSplice } from '../../store/history/replayNotes';
import { readSettings } from '../../domain/projectSettings';
import { showWarning } from '../../utils/toastStore';
import { CollaborationManager } from './CollaborationManager';
import { ConflictResolver } from './ConflictResolver';
import { addTrack, removeTrack, updateTrack } from '../../store/actions/trackActions';
import { setMasterEffects, updateMasterPan } from '../../store/projectActions';
import { notifyProjectChange } from '../../store/projectEvents';
import { getProject, setProject } from '../../store/projectState';
import { migrateProjectAtLoad } from '../../store/projectMigration';
import { subscribeToProjectChanges, subscribeToTrackChanges, subscribeToMidiPartChanges, subscribeToMidiNoteChanges, subscribeToAudioClipChanges } from '../../store/projectEvents';
import type { ProjectChangeEvent, TrackChangeEvent, MidiPartChangeEvent, MidiNoteChangeEvent } from '../../store/projectEvents';
import { createSimpleTiming, getBpm, getTimeSignature } from '../../utils/midiTickUtils';
import { clearTimingCache } from '../../domain/timing/timingCache';
import type { P2PMessage, RemoteChange, InitialStateMessage, ChangeMessage } from './types/p2p';
import { getP2PMessageIdentity } from './messageIdentity';
import { generateUUID } from './utils/uuid';
import type { Effect, MidiNote, MidiPart, Project, Track } from '../../types/project';
import { addMidiPart, removeMidiPart, updateMidiPart, findMidiPart, trimMidiPartStart } from '../../store/midiPartActions';
import { addNoteToMidiPart, updateNoteInMidiPart, removeNoteFromMidiPart, addMultipleNotesToMidiPart, removeMultipleNotesFromMidiPart } from '../../store/actions/noteActions';

import { readAudioClip } from '../../domain/audio/audioClips';
import { addSoundInfo, dropAudioClip, findAudioClip, putAudioClip } from '../../store/actions/audioClipActions';
import type { AudioClip, ProjectAudioFile } from '../../types/project';

type SerializableValue = string | number | boolean | null | SerializableValue[] | { [key: string]: SerializableValue };
type SerializableRecord = { [key: string]: SerializableValue };
const PROTOCOL_VERSION = 3;
// 오디오 조각은 모르는 종류의 변경을 무시하는 이전 버전과도 함께 쓸 수 있어 버전을 올리지 않았습니다.
function sharedTrack({ id, name, instrument, volume, pan, effects, kind, midiProgram, midiMix }: Track) {
  // 종류는 오디오 트랙만 보냅니다. 악기 트랙의 메시지는 이전과 같습니다.
  return {
    id, name, instrument, volume, pan, effects: structuredClone(effects),
    ...(kind === 'audio' && { kind }),
    ...(midiProgram && { midiProgram: structuredClone(midiProgram) }),
    ...(midiMix && { midiMix: structuredClone(midiMix) }),
  };
}

function isMixerChange(change: RemoteChange) {
  return ['channel-volume', 'channel-pan', 'channel-effect', 'master-pan', 'master-effect'].includes(change.type);
}

/**
 * 게스트가 보낸 순서에서 추가할 트랙의 자리만 찾는다. 목록이 낡았을 수 있으므로 다른 트랙은 옮기지 않는다.
 * 바로 앞의 남아 있는 트랙 뒤에 두고, 없으면 맨 앞에 둔다. 목록을 쓸 수 없으면 undefined(맨 뒤)이다.
 */
function placeFromOrder(order: unknown, trackId: string): number | undefined {
  if (!Array.isArray(order)) return undefined;
  const at = order.indexOf(trackId);
  if (at < 0) return undefined;
  const ids = getProject().tracks.map(track => track.id);
  for (let i = at - 1; i >= 0; i--) {
    const found = ids.indexOf(order[i] as string);
    if (found >= 0) return found + 1;
  }
  return 0;
}

function changesTrackOrder(change: RemoteChange) {
  return change.type === 'track-add' || change.type === 'track-remove';
}
type MidiPartChangeValue = {
  action: 'add' | 'remove' | 'update' | 'move' | 'resize' | 'trimStart';
  part?: MidiPart;
  changes?: Partial<MidiPart>;
  newStartTick?: number;
  newDurationTicks?: number;
};
type AudioClipChangeValue = {
  action: 'add' | 'remove' | 'update';
  clip?: AudioClip;
  /** 조각이 쓰는 소리의 정보. 데이터는 따로 보냅니다. */
  sound?: ProjectAudioFile;
};
type MidiNoteChangeValue = {
  action: 'add' | 'remove' | 'update' | 'addMultiple' | 'removeMultiple';
  note?: MidiNote;
  noteIndex?: number;
  changes?: Partial<MidiNote>;
  notes?: MidiNote[];
  noteIndices?: number[];
};

/**
 * SyncManager
 * Star 토폴로지: 호스트가 중앙 집중식으로 상태 관리
 */
export class SyncManager {
  private collaborationManager: CollaborationManager;
  private clientId: string;
  private isHost: boolean;
  private messageHistory: Set<string> = new Set(); // 중복 메시지 방지
  private maxHistorySize: number = 1000;
  private suppressOutgoing: boolean = false;
  private awaitingBaseline = false;
  /** 이 세션에서 호스트 프로젝트를 한 번이라도 적용했는지 */
  private hasHostBaseline = false;
  private baselineFailures = 0;
  private legacyPeers = new Set<string>();
  private waitingParts = new Map<string, { trackId: string; messages: ChangeMessage[] }>();
  private waitingCount = 0;
  private removedTracks = new Set<string>();
  private conflictResolver: ConflictResolver = new ConflictResolver();

  // 변경사항 적용 콜백 (UI 업데이트용)
  private changeCallbacks: Array<(change: RemoteChange) => void> = [];
  
  // 충돌 대기 중인 변경사항 (로컬 변경사항)
  private pendingLocalChanges: Map<string, RemoteChange> = new Map();
  private pendingLocalChangeTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  
  private mixerWinners = new Map<string, RemoteChange>();
  private mixerTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private trailingMixerUpdates = new Map<string, () => void>();

  private unsubscribeCallbacks: Array<() => void> = [];

  constructor(collaborationManager: CollaborationManager) {
    this.collaborationManager = collaborationManager;
    this.clientId = collaborationManager.getClientId();
    this.isHost = collaborationManager.getIsHost();

    // P2P 메시지 수신 콜백 등록
    this.unsubscribeCallbacks.push(
      this.collaborationManager.onP2PMessage((message) => {
        this.handleP2PMessage(message);
      })
    );

    // 프로젝트 변경 이벤트 구독 (호스트/게스트 모두)
    this.unsubscribeCallbacks.push(
      this.subscribeToProjectChanges(),
      this.subscribeToTrackChanges(),
      this.subscribeToMidiPartChanges(),
      this.subscribeToMidiNoteChanges(),
      this.subscribeToAudioClipChanges()
    );

  }

  /**
   * 호스트: 게스트 연결 시 초기 상태 전송
   */
  onGuestConnected(guestId: string): void {
    if (!this.isHost) {
      throw new Error('Only host can send initial state');
    }


    this.collaborationManager.sendToGuest(guestId, this.snapshotMessage());
  }

  private snapshotMessage(): InitialStateMessage {
    const project = getProject();
    const initialStateMessage: InitialStateMessage = {
      protocolVersion: PROTOCOL_VERSION,
      id: generateUUID(),
      type: 'initial-state',
      from: this.clientId,
      timestamp: Date.now(),
      data: {
        projectState: this.serializeProject(project),
        isInitial: true
      }
    };

    return initialStateMessage;
  }

  /**
   * 호스트: 게스트 변경사항 수신 콜백 등록
   */
  onGuestChange(_guestId: string, callback: (change: RemoteChange) => void): void {
    if (!this.isHost) {
      throw new Error('Only host can register guest change callback');
    }

    // 게스트로부터 메시지 수신 시 콜백 호출
    // handleP2PMessage에서 처리됨
    this.changeCallbacks.push(callback);
  }

  /**
   * 호스트: 모든 게스트에게 변경사항 브로드캐스트
   */
  broadcastChange(change: RemoteChange): void {
    if (!this.isHost) {
      throw new Error('Only host can broadcast changes');
    }

    this.deliverLocalChange(change, value => this.sendBroadcastChange(value));
  }

  /**
   * 변경사항 전송 (실제 전송 로직)
   */
  private sendBroadcastChange(change: RemoteChange): void {
    const changeMessage: ChangeMessage = {
      protocolVersion: PROTOCOL_VERSION,
      id: generateUUID(),
      type: 'change',
      from: this.clientId,
      timestamp: Date.now(),
      data: {
        change,
        ...(changesTrackOrder(change) && { trackOrder: getProject().tracks.map(t => t.id) }),
      }
    };

    this.collaborationManager.broadcastToAll(changeMessage);
  }

  private schedulePendingLocalChangeCleanup(conflictKey: string): void {
    const existingTimer = this.pendingLocalChangeTimers.get(conflictKey);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
    }

    const timer = setTimeout(() => {
      this.pendingLocalChanges.delete(conflictKey);
      this.pendingLocalChangeTimers.delete(conflictKey);
    }, 5000);

    this.pendingLocalChangeTimers.set(conflictKey, timer);
  }

  private deliverLocalChange(change: RemoteChange, send: (value: RemoteChange) => void): void {
    // Ordered list operations are not last-write-wins values. Never collapse independent edits.
    if (change.type === 'midi-part' || change.type === 'midi-note' || change.type === 'audio-clip'
      || changesTrackOrder(change)) {
      send(change);
      return;
    }
    const key = this.getConflictKey(change);
    if (!isMixerChange(change)) {
      this.pendingLocalChanges.set(key, change);
      this.schedulePendingLocalChangeCleanup(key);
      send(change);
      return;
    }
    const previous = this.mixerWinners.get(key);
    if (previous && change.timestamp <= previous.timestamp) change = { ...change, timestamp: previous.timestamp + 1 };
    this.mixerWinners.set(key, change);
    if (this.mixerTimers.has(key)) {
      const latest = structuredClone(change);
      this.trailingMixerUpdates.set(key, () => send(latest));
      return;
    }
    send(change);
    const flush = () => {
      this.mixerTimers.delete(key);
      const trailing = this.trailingMixerUpdates.get(key);
      if (!trailing) return;
      this.trailingMixerUpdates.delete(key);
      trailing();
      this.mixerTimers.set(key, setTimeout(flush, 100));
    };
    this.mixerTimers.set(key, setTimeout(flush, 100));
  }

  /**
   * 호스트: 변경사항 적용 (로컬 변경사항)
   */
  applyChange(change: RemoteChange): void {
    this.applyRemoteChange(change);
  }

  /**
   * 게스트: 호스트 변경사항 수신 콜백 등록
   */
  onHostChange(callback: (change: RemoteChange) => void): void {
    if (this.isHost) {
      throw new Error('Host cannot register host change callback');
    }
    this.changeCallbacks.push(callback);
  }

  /**
   * 게스트: 호스트에게 변경사항 전송
   */
  sendChangeToHost(change: RemoteChange): void {
    if (this.isHost) {
      throw new Error('Host cannot send change to host');
    }

    if (this.awaitingBaseline) {
      showWarning('Waiting for the host project. This edit could not be shared.');
      return;
    }
    this.deliverLocalChange(change, value => this.sendChangeToHostMessage(value));
  }

  /**
   * 호스트에게 변경사항 전송 (실제 전송 로직)
   */
  private sendChangeToHostMessage(change: RemoteChange): void {
    // 복원한 트랙처럼 맨 뒤가 아닌 추가만 자리를 알린다. 맨 뒤 추가는 호스트의 기본 동작과 같다.
    const order = change.type === 'track-add' ? getProject().tracks.map(t => t.id) : [];
    const changeMessage: ChangeMessage = {
      protocolVersion: PROTOCOL_VERSION,
      id: generateUUID(),
      type: 'change',
      from: this.clientId,
      timestamp: Date.now(),
      data: {
        change,
        ...(order.length && order[order.length - 1] !== change.trackId ? { trackOrder: order } : {}),
      }
    };

    this.collaborationManager.sendToHost(changeMessage);
  }

  /**
   * 게스트: 초기 프로젝트 상태 적용
   */
  applyProjectState(state: unknown): boolean {
    if (this.isHost) {
      throw new Error('Host cannot apply project state');
    }


    try {
      this.suppressOutgoing = true;
      const localMasterVolume = getProject().masterVolume;
      const project = this.deserializeProject(state);
      project.masterVolume = localMasterVolume;
      // 범위는 방 안에서도 각자의 것이다. 처음 받은 곡에는 범위가 없고, 다시 동기화할 때는 내 범위를 유지한다.
      project.exportRangeMeasureStart = this.hasHostBaseline ? getProject().exportRangeMeasureStart ?? null : null;
      project.exportRangeMeasureEnd = this.hasHostBaseline ? getProject().exportRangeMeasureEnd ?? null : null;
      const local = new Map(getProject().tracks.map(t => [t.id, t]));
      for (const track of project.tracks) {
        const flags = local.get(track.id);
        track.mute = flags?.mute ?? false;
        track.solo = flags?.solo ?? false;
        track.mutedBySolo = flags?.mutedBySolo ?? false;
        track.previousMute = flags?.previousMute;
      }
      if ([...local.values()].some(track => track.solo) && !project.tracks.some(track => track.solo)) {
        for (const track of project.tracks) track.mutedBySolo = false;
      }
      this.clearMixerState();
      this.waitingParts.clear();
      this.waitingCount = 0;
      this.removedTracks.clear();
      // Todo는 공유하지 않습니다. 받은 목록은 버리고, 처음에는 빈 목록으로, 다시 받을 때는 게스트가 쓴 것을 둡니다.
      const localTodos = this.hasHostBaseline ? getProject().todos : undefined;
      delete project.todos;
      if (localTodos) project.todos = localTodos;
      const ownBufferSize = readSettings(getProject()).audioBufferSize;
      const settings = { ...readSettings(project) };
      delete settings.audioBufferSize;
      if (ownBufferSize !== undefined) settings.audioBufferSize = ownBufferSize;
      project.settings = settings;
      setProject(project);
      this.hasHostBaseline = true;
      return true;
    } catch (error) {
      console.error('[SyncManager] Failed to apply project state:', error);
      return false;
    } finally {
      this.suppressOutgoing = false;
    }
  }

  /**
   * Guest: request host state
   */
  requestInitialState(): void {
    if (this.isHost) {
      throw new Error('Host cannot request initial state');
    }

    this.awaitingBaseline = true;
    const requestMessage: P2PMessage = {
      protocolVersion: PROTOCOL_VERSION,
      id: generateUUID(),
      type: 'state-request',
      from: this.clientId,
      timestamp: Date.now()
    };

    this.collaborationManager.sendToHost(requestMessage);
  }

  /**
   * P2P 메시지 처리
   */
  private handleP2PMessage(message: P2PMessage): void {
    if (['initial-state', 'state-request', 'change'].includes(message.type) && (message.protocolVersion ?? 1) < PROTOCOL_VERSION && !this.legacyPeers.has(message.from)) {
      this.legacyPeers.add(message.from);
      showWarning('Update older collaborators to synchronize compound note edits.');
      console.warn('[SyncManager] Peer uses an older sync protocol; live track changes may require an upgrade.');
    }
    // 중복 메시지 방지
    const messageId = getP2PMessageIdentity(message);
    if (this.messageHistory.has(messageId)) {
      return;
    }
    

    // 히스토리 크기 제한
    if (this.messageHistory.size >= this.maxHistorySize) {
      const firstKey = this.messageHistory.values().next().value;
      if (firstKey !== undefined) {
        this.messageHistory.delete(firstKey);
      }
    }
    this.messageHistory.add(messageId);

    if (message.type === 'part-repair-request' && this.isHost && typeof message.data === 'string') {
      this.sendPartRepair(message.from, message.data);
      return;
    }
    if (message.type === 'part-repair' && !this.isHost) {
      const { partId, part } = message.data as { partId: string; part: MidiPart | null };
      this.suppressOutgoing = true;
      try {
        if (!part) removeMidiPart(partId, true);
        else if (part.id === partId) {
          if (findMidiPart(partId)) updateMidiPart(partId, { notes: part.notes }, true);
          else addMidiPart(part, true);
        }
      } finally { this.suppressOutgoing = false; }
      showWarning('Conflicting note edits were restored from the host for this clip.');
      return;
    }
    if (message.type === 'initial-state') {
      // 게스트: 초기 상태 수신
      const initialStateMessage = message as InitialStateMessage;
      if (!this.isHost) {
        if (this.applyProjectState(initialStateMessage.data.projectState)) {
          this.awaitingBaseline = false;
          this.baselineFailures = 0;
        } else if (++this.baselineFailures <= 3) {
          this.requestInitialState();
        } else {
          // 잘못된 기준 위에서 편집을 계속하지 않도록 차단 상태를 유지합니다.
          showWarning('Could not load the host project. Leave the session and join again.');
        }
      }
    } else if (message.type === 'state-request') {
      if (this.isHost) {
        this.onGuestConnected(message.from);
      }
    } else if (message.type === 'change') {
      // 변경사항 수신
      if (!this.isHost && this.awaitingBaseline) return;
      this.handleChangeMessage(message as ChangeMessage);
    }
  }

  private handleChangeMessage(changeMessage: ChangeMessage): void {
    if (this.deferChild(changeMessage)) return;
    const change = changeMessage.data.change;

    if (change.type === 'midi-note' && (change.value as { action: string }).action === 'patch') {
      if (!change.partId) return;
      const part = findMidiPart(change.partId);
      const notes = part && applyNotePatch(part.notes, (change.value as { splices: NoteSplice[] }).splices);
      if (!notes || !part) {
        if (this.isHost) this.sendPartRepair(changeMessage.from, change.partId);
        else this.collaborationManager.sendToHost(this.repairMessage('part-repair-request', change.partId));
        return;
      }
      part.notes = notes;
      notifyProjectChange({ type: 'midiPart', partId: change.partId });
      this.changeCallbacks.forEach(cb => cb(change));
      if (this.isHost) {
        const outgoing = this.legacyPeers.size
          ? { ...changeMessage, data: { change: this.notesReplacement(change.partId) } } : changeMessage;
        this.collaborationManager.broadcastToOthers(changeMessage.from, outgoing);
      }
      return;
    }
    if (this.isHost) {
      // 호스트: 게스트로부터 변경사항 수신
      // 충돌 감지 및 해결
      const resolvedChange = this.resolveConflictIfNeeded(change);
      this.applyRemoteChange(resolvedChange, changeMessage.data.trackOrder);
      if (changesTrackOrder(resolvedChange)) {
        this.sendBroadcastChange(resolvedChange);
        if (change.type === 'track-add' && change.trackId) this.releaseChildren(change.trackId); // Acknowledge optimistic adds with the authoritative lane order.
        return;
      }

      // 해결된 변경사항을 다른 게스트들에게 브로드캐스트
      const resolvedChangeMessage: ChangeMessage = {
        ...changeMessage,
        ...(resolvedChange !== change && { id: generateUUID(), from: this.clientId }),
        data: {
          ...changeMessage.data,
          change: resolvedChange
        }
      };
      this.collaborationManager.broadcastToOthers(changeMessage.from, resolvedChangeMessage);
      if (resolvedChange !== change) this.collaborationManager.sendToGuest(changeMessage.from, resolvedChangeMessage);
    } else {
      // 게스트: 호스트로부터 변경사항 수신 → 적용
      if (!isMixerChange(change) || this.resolveConflictIfNeeded(change) === change) this.applyRemoteChange(change);
      if (change.type === 'track-add' && change.trackId) this.releaseChildren(change.trackId);
      const order = changeMessage.data.trackOrder;
      if (changesTrackOrder(change) && Array.isArray(order)) {
        const slots = new Map(order.map((id, index) => [id, index]));
        getProject().tracks.sort((a, b) => (slots.get(a.id) ?? Infinity) - (slots.get(b.id) ?? Infinity));
        notifyProjectChange({ type: 'track', trackId: change.trackId });
      }
    }
  }

  /**
   * 충돌 해결 (필요시)
   * 로컬 변경사항과 원격 변경사항 간 충돌을 감지하고 해결합니다.
   */
  private deferChild(message: ChangeMessage): boolean {
    const change = message.data.change;
    // 파트와 오디오 조각은 트랙보다 먼저 올 수 있습니다.
    const id = change.type === 'audio-clip' ? change.clipId : change.partId;
    if (!id || (change.type !== 'midi-part' && change.type !== 'midi-note' && change.type !== 'audio-clip')) return false;
    const value = change.value as MidiPartChangeValue | AudioClipChangeValue;
    let entry = this.waitingParts.get(id);
    if (entry && change.type !== 'midi-note' && value.action === 'remove') {
      this.waitingCount -= entry.messages.length;
      this.waitingParts.delete(id);
      return false;
    }
    if (!entry) {
      const child = 'clip' in value ? value.clip : (value as MidiPartChangeValue).part;
      if (change.type === 'midi-note' || value.action !== 'add' || !child ||
          child.id !== id || findMidiPart(id) || findAudioClip(id) || this.removedTracks.has(child.trackId) ||
          getProject().tracks.some(t => t.id === child.trackId)) return false;
      entry = { trackId: child.trackId, messages: [] };
      this.waitingParts.set(id, entry);
    }
    if (this.waitingCount >= 1024) {
      this.waitingParts.clear();
      this.waitingCount = 0;
      if (this.isHost) this.collaborationManager.broadcastToAll(this.snapshotMessage());
      else this.requestInitialState();
      return true;
    }
    entry.messages.push(message);
    this.waitingCount++;
    return true;
  }

  private releaseChildren(trackId: string, discard = false): void {
    if (!discard && !getProject().tracks.some(track => track.id === trackId)) return;
    for (const [partId, entry] of this.waitingParts) {
      if (entry.trackId !== trackId) continue;
      this.waitingParts.delete(partId);
      this.waitingCount -= entry.messages.length;
      if (!discard && !this.removedTracks.has(trackId)) {
        for (const message of entry.messages) this.handleChangeMessage(message);
      }
    }
  }

  private resolveConflictIfNeeded(remoteChange: RemoteChange): RemoteChange {
    const conflictKey = this.getConflictKey(remoteChange);
    if (isMixerChange(remoteChange)) {
      const previous = this.mixerWinners.get(conflictKey);
      const winner = previous ? this.conflictResolver.resolveConflict({
        local: previous, remote: remoteChange, conflictType: 'same-resource',
      }) : remoteChange;
      if (winner === remoteChange) {
        this.mixerWinners.set(conflictKey, winner);
        clearTimeout(this.mixerTimers.get(conflictKey));
        this.mixerTimers.delete(conflictKey);
        this.trailingMixerUpdates.delete(conflictKey);
      }
      return winner;
    }
    const localChange = this.pendingLocalChanges.get(conflictKey);

    if (localChange && this.conflictResolver.detectConflict(localChange, remoteChange)) {
      // 충돌 발견: LWW 전략으로 해결
      const resolved = this.conflictResolver.resolveConflict({
        local: localChange,
        remote: remoteChange,
        conflictType: 'same-resource'
      });
      
      // 해결된 변경사항이 로컬 변경사항이면 pending에서 제거
      if (resolved.clientId === this.clientId) {
        this.pendingLocalChanges.delete(conflictKey);
      }
      
      return resolved;
    }

    // 충돌 없음: 원격 변경사항 그대로 사용
    return remoteChange;
  }

  /**
   * 충돌 키 생성
   */
  private getConflictKey(change: RemoteChange): string {
    switch (change.type) {
      case 'channel-volume':
      case 'channel-name':
      case 'channel-instrument':
      case 'channel-pan':
      case 'channel-effect':
        return `${change.type}:${change.trackId}`;
      case 'master-pan':
      case 'master-effect':
        return change.type;
      case 'midi-part':
        return `${change.type}:${change.partId}`;
      case 'audio-clip':
        return `${change.type}:${change.clipId}`;
      case 'midi-note':
        return `${change.type}:${change.partId}:${change.noteId}`;
      case 'bpm':
      case 'time-signature':
        return change.type;
      default:
        return `${change.type}:${change.timestamp}`;
    }
  }

  /**
   * 원격 변경사항 적용
   */
  private applyRemoteChange(change: RemoteChange, guestOrder?: unknown): void {

    try {
      this.suppressOutgoing = true;
      const project = getProject();

      switch (change.type) {
        case 'track-add': {
          const track = change.value as Track;
          if (!change.trackId || track?.id !== change.trackId || this.removedTracks.has(track.id)) break;
          addTrack({ ...sharedTrack(track), solo: false, mute: false, mutedBySolo: false }, 'peer',
            placeFromOrder(guestOrder, track.id));
          break;
        }
        case 'track-remove':
          if (change.trackId) {
            this.removedTracks.add(change.trackId);
            this.releaseChildren(change.trackId, true);
            removeTrack(change.trackId);
          }
          break;
        case 'channel-name':
          if (change.trackId && typeof change.value === 'string') updateTrack(change.trackId, { name: change.value });
          break;
        case 'channel-instrument':
          if (change.trackId && typeof change.value === 'string') {
            // 값의 검사는 읽는 쪽(readMidiPrograms)이 합니다. 없으면 악기 변경이 음색을 버립니다.
            updateTrack(change.trackId, {
              instrument: change.value, ...(change.midiProgram && { midiProgram: change.midiProgram }),
            });
          }
          break;
        case 'channel-volume':
          if (change.trackId && typeof change.value === 'number') updateTrack(change.trackId, { volume: change.value });
          break;

        case 'channel-pan':
          if (change.trackId && typeof change.value === 'number') updateTrack(change.trackId, { pan: change.value });
          break;

        case 'channel-effect':
          if (change.trackId && Array.isArray(change.value)) updateTrack(change.trackId, { effects: change.value });
          break;

        case 'midi-part': {
          // 미디파트 변경 (추가, 삭제, 업데이트, 이동, 리사이즈)
          const value = change.value as MidiPartChangeValue;
          const action = value.action;
          
          switch (action) {
            case 'add':
              // 파트 추가 (skipHistory=true로 설정하여 동기화 메시지가 다시 전송되지 않도록)
              if (value.part && !findMidiPart(value.part.id) && !this.removedTracks.has(value.part.trackId)) {
                if (project.tracks.some(t => t.id === value.part!.trackId)) addMidiPart(value.part, true);

              }
              break;

            case 'remove':
              // 파트 삭제
              if (change.partId) {
                removeMidiPart(change.partId, true);
              }
              break;

            case 'update':
              // 파트 업데이트
              if (change.partId && value.changes) {
                updateMidiPart(change.partId, value.changes, true);
              }
              break;

            case 'move':
              // 파트 이동
              if (change.partId && value.newStartTick !== undefined) {
                updateMidiPart(change.partId, { startTick: value.newStartTick }, true);
              }
              break;

            case 'trimStart':
              if (change.partId && value.newStartTick !== undefined && value.newDurationTicks !== undefined) {
                trimMidiPartStart(change.partId, value.newStartTick, value.newDurationTicks, true);
              }
              break;
            case 'resize':
              // 파트 리사이즈
              if (change.partId && value.newDurationTicks !== undefined) {
                updateMidiPart(change.partId, { durationTicks: value.newDurationTicks }, true);
              }
              break;
          }
          break;
        }

        case 'audio-clip': {
          const value = change.value as AudioClipChangeValue;
          if (value.action === 'remove') {
            if (change.clipId) dropAudioClip(change.clipId);
            break;
          }
          const clip = readAudioClip(value.clip);
          // 지운 조각이 늦게 온 수정으로 되살아나지 않게 합니다.
          if (!clip || this.removedTracks.has(clip.trackId) || (value.action === 'add') === !!findAudioClip(clip.id)) break;
          addSoundInfo(value.sound);
          putAudioClip(clip);
          break;
        }

        case 'midi-note': {
          // 미디 노트 변경 (추가, 삭제, 업데이트)
          const value = change.value as MidiNoteChangeValue;
          const action = value.action;
          const part = change.partId ? findMidiPart(change.partId) : null;

          if (!part) break;

          switch (action) {
            case 'add':
              // 노트 추가
              if (value.note) {
                addNoteToMidiPart(change.partId!, value.note, true);
              }
              break;

            case 'remove':
              // 노트 삭제
              if (value.noteIndex !== undefined) {
                removeNoteFromMidiPart(change.partId!, value.noteIndex, true);
              }
              break;

            case 'update':
              // 노트 업데이트
              if (value.noteIndex !== undefined && value.changes) {
                updateNoteInMidiPart(change.partId!, value.noteIndex, value.changes, true);
              }
              break;

            case 'addMultiple':
              // 여러 노트 추가
              if (value.notes) {
                addMultipleNotesToMidiPart(change.partId!, value.notes, true);
              }
              break;

            case 'removeMultiple':
              // 여러 노트 삭제
              if (value.noteIndices) {
                removeMultipleNotesFromMidiPart(change.partId!, value.noteIndices, true);
              }
              break;
          }
          break;
        }

        case 'time-signature': {
          // 타임 시그니처 변경
          const timeSignature = change.value as [number, number];
          if (!project.timing) {
            const bpm = getBpm(project);
            project.timing = createSimpleTiming(bpm, timeSignature);
          } else {
            // timeSigMap[0] 업데이트 (tick=0의 타임 시그니처 이벤트)
            if (project.timing.timeSigMap.length === 0) {
              project.timing.timeSigMap.push({ tick: 0, num: timeSignature[0], den: timeSignature[1] });
            } else {
              project.timing.timeSigMap[0].num = timeSignature[0];
              project.timing.timeSigMap[0].den = timeSignature[1];
            }
          }
          // 타임 시그니처 변경 시 시간 변환 캐시 클리어
          clearTimingCache();
          notifyProjectChange({ type: 'timeSignature', timeSignature });
          break;
        }

        case 'bpm': {
          // BPM 변경
          const bpm = change.value as number;
          if (!project.timing) {
            const timeSignature = getTimeSignature(project);
            project.timing = createSimpleTiming(bpm, timeSignature);
          } else {
            // tempoMap[0] 업데이트 (tick=0의 템포 이벤트)
            if (project.timing.tempoMap.length === 0) {
              project.timing.tempoMap.push({ tick: 0, mpqn: 60000000 / bpm });
            } else {
              project.timing.tempoMap[0].mpqn = 60000000 / bpm;
            }
          }
          // BPM 변경 시 시간 변환 캐시 클리어
          clearTimingCache();
          notifyProjectChange({ type: 'bpm', bpm });
          break;
        }

        case 'master-pan': {
          // 마스터 패닝 변경
          if (typeof change.value === 'number') updateMasterPan(change.value);
          break;
        }

        case 'master-effect': {
          // 마스터 이펙트 변경
          if (Array.isArray(change.value)) setMasterEffects(change.value as Effect[]);
          break;
        }
        default:
          console.warn('[SyncManager] Ignoring unknown change type:', change.type);
          return;
      }

      // 콜백 호출
      this.changeCallbacks.forEach(cb => cb(change));
    } catch (error) {
      console.error('[SyncManager] Failed to apply remote change:', error);
    } finally {
      this.suppressOutgoing = false;
    }
  }

  /**
   * 호스트: 프로젝트 변경 이벤트 구독
   */
  private subscribeToProjectChanges(): () => void {
    return subscribeToProjectChanges((event) => {
      if (this.suppressOutgoing) {
        return;
      }
      // 로컬 변경사항을 RemoteChange로 변환
      const change = this.projectChangeToRemoteChange(event);
      if (change) {
        if (this.isHost) {
          this.broadcastChange(change);
        } else {
          this.sendChangeToHost(change);
        }
      }
    });
  }

  /**
   * 호스트: 트랙 변경 이벤트 구독
   */
  private subscribeToTrackChanges(): () => void {
    return subscribeToTrackChanges((event) => {
      if (this.suppressOutgoing) {
        return;
      }
      // 트랙 변경사항을 RemoteChange로 변환
      for (const change of this.trackChangesToRemote(event)) {
        if (this.isHost) this.broadcastChange(change);
        else this.sendChangeToHost(change);
      }
      if (event.type === 'add') this.releaseChildren(event.trackId);
    });
  }

  /**
   * 호스트: 미디파트 변경 이벤트 구독
   */
  private subscribeToMidiPartChanges(): () => void {
    return subscribeToMidiPartChanges((event) => {
      if (this.suppressOutgoing) {
        return;
      }
      // 미디파트 변경사항을 RemoteChange로 변환
      const change = this.midiPartChangeToRemoteChange(event);
      if (change) {
        if (this.isHost) {
          this.broadcastChange(change);
        } else {
          this.sendChangeToHost(change);
        }
      }
    });
  }

  /**
   * 호스트: 미디 노트 변경 이벤트 구독
   */
  private subscribeToMidiNoteChanges(): () => void {
    return subscribeToMidiNoteChanges((event) => {
      if (this.suppressOutgoing) {
        return;
      }
      // 미디 노트 변경사항을 RemoteChange로 변환
      const change = this.midiNoteChangeToRemoteChange(event);
      if (change) {
        if (this.isHost) {
          this.broadcastChange(change);
        } else {
          this.sendChangeToHost(change);
        }
      }
    });
  }

  private subscribeToAudioClipChanges(): () => void {
    return subscribeToAudioClipChanges((event) => {
      if (this.suppressOutgoing) return;
      const clip = event.type === 'remove' ? undefined : event.clip;
      const clipId = event.type === 'remove' ? event.clipId : event.clip.id;
      const sound = clip && getProject().audioFiles?.find(entry => entry.id === clip.soundId);
      const change: RemoteChange = {
        type: 'audio-clip',
        clipId,
        trackId: clip?.trackId,
        value: { action: event.type, ...(clip && { clip }), ...(sound && { sound }) },
        timestamp: Date.now(),
        clientId: this.clientId,
      };
      if (this.isHost) this.broadcastChange(change);
      else this.sendChangeToHost(change);
    });
  }

  /**
   * 트랙 변경 이벤트를 RemoteChange로 변환
   */
  private trackChangesToRemote(event: TrackChangeEvent): RemoteChange[] {
    const base = { trackId: event.trackId, timestamp: Date.now(), clientId: this.clientId };
    if (event.type === 'add') {
      const track = getProject().tracks.find(t => t.id === event.trackId);
      return track ? [{ ...base, type: 'track-add', value: sharedTrack(track) }] : [];
    }
    if (event.type === 'remove') {
      this.removedTracks.add(event.trackId);
      this.releaseChildren(event.trackId, true);
      return [{ ...base, type: 'track-remove', value: null }];
    }
    const properties = [
      ['volume', 'channel-volume'], ['pan', 'channel-pan'], ['effects', 'channel-effect'],
      ['name', 'channel-name'], ['instrument', 'channel-instrument'],
    ] as const;
    return properties.flatMap(([key, type]) => event.changes[key] === undefined ? [] : [{
      ...base, type, value: event.changes[key],
      ...(key === 'instrument' && event.changes.midiProgram && { midiProgram: event.changes.midiProgram }),
    }]);
  }

  /**
   * 프로젝트 변경 이벤트를 RemoteChange로 변환
   */
  private projectChangeToRemoteChange(event: ProjectChangeEvent): RemoteChange | null {
    const timestamp = Date.now();

    switch (event.type) {
      case 'bpm': {
        // BPM 변경
        return {
          type: 'bpm',
          value: event.bpm,
          timestamp,
          clientId: this.clientId
        };
      }

      case 'timeSignature': {
        // 타임 시그니처 변경
        return {
          type: 'time-signature',
          value: event.timeSignature,
          timestamp,
          clientId: this.clientId
        };
      }

      case 'master': {
        // 마스터 볼륨은 클라이언트별 로컬 값으로 유지하고 패닝과 이펙트만 동기화한다.
        if (event.changes.pan !== undefined) {
          return {
            type: 'master-pan',
            value: event.changes.pan,
            timestamp,
            clientId: this.clientId
          };
        }

        if (event.changes.effects !== undefined) {
          return {
            type: 'master-effect',
            value: event.changes.effects,
            timestamp,
            clientId: this.clientId
          };
        }

        return null;
      }

      case 'track': {
        // 트랙 변경 (어떤 변경인지 알 수 없음)
        // ProjectChangeEvent가 구체적인 변경 정보를 포함하지 않으므로 동기화 불가
        // 실제로는 TrackChangeEvent를 통해 처리됨
        return null;
      }

      case 'midiPart': {
        // 미디파트 변경 (어떤 변경인지 알 수 없음)
        // ProjectChangeEvent가 구체적인 변경 정보를 포함하지 않으므로 동기화 불가
        // 실제로는 MidiPartChangeEvent를 통해 처리됨
        return null;
      }

      case 'todos':
      case 'settings':
        // 공유하지 않으므로 메시지도 '공유할 수 없었다'는 경고도 만들지 않는다.
        return null;

      default:
        return null;
    }
  }

  /**
   * 미디파트 변경 이벤트를 RemoteChange로 변환
   */
  private midiPartChangeToRemoteChange(event: MidiPartChangeEvent): RemoteChange | null {
    const timestamp = Date.now();

    switch (event.type) {
      case 'add':
        return {
          type: 'midi-part',
          partId: event.part.id,
          trackId: event.part.trackId,
          value: { action: 'add', part: event.part },
          timestamp,
          clientId: this.clientId
        };

      case 'remove':
        return {
          type: 'midi-part',
          partId: event.partId,
          value: { action: 'remove', partId: event.partId },
          timestamp,
          clientId: this.clientId
        };

      case 'update':
        return {
          type: 'midi-part',
          partId: event.partId,
          value: { action: 'update', changes: event.changes },
          timestamp,
          clientId: this.clientId
        };

      case 'move':
        return {
          type: 'midi-part',
          partId: event.partId,
          value: { action: 'move', newStartTick: event.newStartTick },
          timestamp,
          clientId: this.clientId
        };

      case 'trimStart':
        return { type: 'midi-part', partId: event.partId, value: { action: 'trimStart', newStartTick: event.newStartTick,
          newDurationTicks: event.newDurationTicks }, timestamp, clientId: this.clientId };
      case 'resize':
        return {
          type: 'midi-part',
          partId: event.partId,
          value: { action: 'resize', newDurationTicks: event.newDurationTicks },
          timestamp,
          clientId: this.clientId
        };

      default:
        return null;
    }
  }

  /**
   * 미디 노트 변경 이벤트를 RemoteChange로 변환
   */
  private repairMessage(type: 'part-repair' | 'part-repair-request', data: unknown): P2PMessage {
    return { id: generateUUID(), protocolVersion: PROTOCOL_VERSION, type, from: this.clientId, timestamp: Date.now(), data };
  }

  private sendPartRepair(peer: string, partId: string): void {
    this.collaborationManager.sendToGuest(peer, this.repairMessage('part-repair', { partId, part: findMidiPart(partId) ?? null }));
  }

  private notesReplacement(partId: string): RemoteChange {
    // 호스트 전용이며, 전송 계층이 호출 즉시 사본을 만들므로 여기서는 복사하지 않습니다.
    return { type: 'midi-part', partId, timestamp: Date.now(), clientId: this.clientId,
      value: { action: 'update', changes: { notes: findMidiPart(partId)?.notes ?? [] } } };
  }

  private midiNoteChangeToRemoteChange(event: MidiNoteChangeEvent): RemoteChange | null {
    const timestamp = Date.now();

    switch (event.type) {
      case 'patch':
        if (this.legacyPeers.size) {
          if (this.isHost) return this.notesReplacement(event.partId);
          showWarning('Update the host to share this edit. Restoring the session baseline.');
          this.requestInitialState();
          return null;
        }
        return { type: 'midi-note', partId: event.partId, value: { action: 'patch', splices: event.splices },
          timestamp, clientId: this.clientId };

      case 'add':
        return {
          type: 'midi-note',
          partId: event.partId,
          value: { action: 'add', note: event.note, noteIndex: event.noteIndex },
          timestamp,
          clientId: this.clientId
        };

      case 'remove':
        return {
          type: 'midi-note',
          partId: event.partId,
          value: { action: 'remove', noteIndex: event.noteIndex },
          timestamp,
          clientId: this.clientId
        };

      case 'update':
        return {
          type: 'midi-note',
          partId: event.partId,
          value: { action: 'update', noteIndex: event.noteIndex, changes: event.changes },
          timestamp,
          clientId: this.clientId
        };

      case 'addMultiple':
        return {
          type: 'midi-note',
          partId: event.partId,
          value: { action: 'addMultiple', notes: event.notes },
          timestamp,
          clientId: this.clientId
        };

      case 'removeMultiple':
        return {
          type: 'midi-note',
          partId: event.partId,
          value: { action: 'removeMultiple', noteIndices: event.noteIndices },
          timestamp,
          clientId: this.clientId
        };

      default:
        return null;
    }
  }

  /**
   * 프로젝트 직렬화 (초기 상태 전송용)
   */
  private serializeProject(project: Project): SerializableRecord {
    const serialized = this.toSerializableValue(project);

    if (!this.isSerializableRecord(serialized)) {
      throw new Error('Project serialization failed');
    }

    delete serialized.masterVolume;
    delete serialized.todos;
    delete serialized.exportRangeMeasureStart;
    delete serialized.exportRangeMeasureEnd;
    // 버퍼 크기는 각자의 것이다.
    if (this.isSerializableRecord(serialized.settings)) delete serialized.settings.audioBufferSize;
    if (Array.isArray(serialized.tracks)) {
      for (const track of serialized.tracks) {
        if (!this.isSerializableRecord(track)) continue;
        delete track.mute;
        delete track.solo;
        delete track.mutedBySolo;
        delete track.previousMute;
      }
    }
    return serialized;
  }

  /**
   * 프로젝트 역직렬화 (초기 상태 수신용)
   */
  private deserializeProject(state: unknown): Project {
    const serialized = this.toSerializableValue(state);

    if (!this.isSerializableRecord(serialized)) {
      throw new Error('Invalid project state');
    }

    this.assertProjectShape(serialized);

    return migrateProjectAtLoad(serialized as unknown as Project);
  }

  private toSerializableValue(value: unknown, seen: WeakSet<object> = new WeakSet()): SerializableValue | undefined {
    if (value === null) {
      return null;
    }

    switch (typeof value) {
      case 'string':
      case 'boolean':
        return value;
      case 'number':
        return Number.isFinite(value) ? value : null;
      case 'undefined':
      case 'function':
      case 'symbol':
      case 'bigint':
        return undefined;
      case 'object':
        break;
    }

    if (seen.has(value)) {
      return undefined;
    }

    seen.add(value);

    if (Array.isArray(value)) {
      const arrayValue = value.map(item => {
        const serializedItem = this.toSerializableValue(item, seen);
        return serializedItem === undefined ? null : serializedItem;
      });
      seen.delete(value);
      return arrayValue;
    }

    const record: SerializableRecord = {};
    Object.entries(value as Record<string, unknown>).forEach(([key, entryValue]) => {
      const serializedEntry = this.toSerializableValue(entryValue, seen);
      if (serializedEntry !== undefined) {
        record[key] = serializedEntry;
      }
    });

    seen.delete(value);
    return record;
  }

  private isSerializableRecord(value: SerializableValue | undefined): value is SerializableRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private assertProjectShape(state: SerializableRecord): void {
    if (!Array.isArray(state.tracks)) {
      throw new Error('Invalid project state: tracks must be an array');
    }

    if (!Array.isArray(state.midiParts)) {
      throw new Error('Invalid project state: midiParts must be an array');
    }
  }

  /**
   * 연결 종료
   */
  disconnect(): void {
    this.unsubscribeCallbacks.forEach(unsubscribe => unsubscribe());
    this.unsubscribeCallbacks = [];

    this.messageHistory.clear();
    this.legacyPeers.clear();
    this.waitingParts.clear();
    this.waitingCount = 0;
    this.removedTracks.clear();
    this.changeCallbacks = [];
    this.pendingLocalChanges.clear();

    this.pendingLocalChangeTimers.forEach(timer => clearTimeout(timer));
    this.pendingLocalChangeTimers.clear();
    
    this.clearMixerState();
  }

  private clearMixerState(): void {
    this.mixerWinners.clear();
    this.mixerTimers.forEach(timer => clearTimeout(timer));
    this.mixerTimers.clear();
    this.trailingMixerUpdates.clear();
  }
}
