/**
 * 방에 있는 사람의 이름과 작업 위치를 주고받습니다. 곡, 되돌리기 기록, 복구본에는 넣지 않습니다.
 *
 * 게스트는 자기 상태(`presence`)만 호스트에 보내고, 호스트는 전체 명단(`presence-roster`)을 게스트에게 보냅니다.
 * 이 두 타입을 모르는 이전 클라이언트는 메시지를 무시합니다.
 */
import type { ServerToClientMessage } from './SignalingClient';
import type { ConnectionState, P2PMessage } from './types/p2p';
import { subscribeRoom } from './collaborationSession';
import { generateUUID } from './utils/uuid';
import { getDisplayName, normalizeDisplayName, subscribeDisplayName } from '../../utils/displayName';

export interface PresencePeer {
  id: string;
  /** 직접 정한 이름. 비어 있으면 번호로 부릅니다. */
  name: string;
  /** 호스트는 0, 게스트는 1부터 3까지. 이름 대신 쓰는 번호이자 색의 번호입니다. */
  number: number;
  trackId: string | null;
  partId: string | null;
  /** 연결이 잠시 끊겨 작업 위치를 믿을 수 없는 상태 */
  away: boolean;
}

export interface PresenceSnapshot {
  selfId: string;
  /** 자신을 포함한 명단. 방 밖이거나 명단을 보내지 않는 이전 호스트의 방이면 비어 있습니다. */
  peers: PresencePeer[];
}

/** PresenceSession이 CollaborationManager에서 쓰는 부분 */
export interface PresenceLink {
  getClientId(): string;
  getIsHost(): boolean;
  getHostId(): string | null;
  getRoomCode(): string | null;
  sendToHost(message: P2PMessage): void;
  broadcastToAll(message: P2PMessage): void;
  onP2PMessage(callback: (message: P2PMessage) => void): () => void;
  onConnectionStateChange(callback: (peerId: string, state: ConnectionState) => void): void;
  onServerMessage(action: string, callback: (message: ServerToClientMessage) => void): void;
}

/** 위치를 빠르게 바꿔도 초당 약 세 번까지만 보냅니다. */
export const PRESENCE_INTERVAL_MS = 300;
const MAX_GUESTS = 3;

export function peerLabel(peer: Pick<PresencePeer, 'name' | 'number'>): string {
  return peer.name || (peer.number === 0 ? 'Host' : `Guest ${peer.number}`);
}

/** 좁은 곳에 여러 명이 있을 때 쓰는 두 글자 표시 */
export function peerShortLabel(peer: Pick<PresencePeer, 'name' | 'number'>): string {
  if (peer.name) return Array.from(peer.name).slice(0, 2).join('');
  return peer.number === 0 ? 'H' : `G${peer.number}`;
}

export function peerColor(number: number): string {
  return `var(--peer-color-${(number % 4) + 1})`;
}

const empty: PresenceSnapshot = { selfId: '', peers: [] };
let snapshot = empty;
const snapshotListeners = new Set<() => void>();

export const getPresenceSnapshot = () => snapshot;

export function subscribePresence(listener: () => void): () => void {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

function publish(next: PresenceSnapshot): void {
  if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
  snapshot = next;
  snapshotListeners.forEach(listener => listener());
}

let location: Pick<PresencePeer, 'trackId' | 'partId'> = { trackId: null, partId: null };
const locationListeners = new Set<() => void>();

/** 화면에서 고른 트랙과 편집 중인 파트. 방 밖에서도 기억해 두었다가 참가하면 보냅니다. */
export function setLocalLocation(trackId: string | null, partId: string | null): void {
  if (location.trackId === trackId && location.partId === partId) return;
  location = { trackId, partId };
  locationListeners.forEach(listener => listener());
}

function readId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 ? value : null;
}

/** 상대가 보낸 값은 형식을 확인한 뒤에만 씁니다. */
function readPeer(value: unknown): PresencePeer | null {
  const data = value as Partial<Record<keyof PresencePeer, unknown>> | null;
  const id = readId(data?.id);
  const number = data?.number;
  if (!id || typeof number !== 'number' || !Number.isInteger(number) || number < 0 || number > MAX_GUESTS) return null;
  return {
    id, number, name: normalizeDisplayName(data?.name),
    trackId: readId(data?.trackId), partId: readId(data?.partId), away: data?.away === true,
  };
}

export class PresenceSession {
  private readonly link: PresenceLink;
  /** 호스트가 관리하는 게스트 */
  private guests = new Map<string, PresencePeer>();
  /** 재접속한 게스트가 같은 번호를 받도록 방이 끝날 때까지 기억합니다. */
  private numbers = new Map<string, number>();
  /** 게스트가 호스트에게서 받은 명단 */
  private received: PresencePeer[] = [];
  private hostAway = false;
  private hasBaseline = false;
  private lastSent = '';
  private sentAt = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(link: PresenceLink) {
    this.link = link;
    link.onP2PMessage(message => this.handleMessage(message));
    link.onConnectionStateChange((peerId, state) => this.handleConnection(peerId, state));
    link.onServerMessage('participant-joined', message => {
      const id = readId(message.data?.participantId);
      if (id && link.getIsHost() && this.ensureGuest(id)) this.update();
    });
    link.onServerMessage('participant-left', message => {
      const id = readId(message.data?.participantId);
      if (id) this.remove(id);
    });
    subscribeRoom(() => {
      if (link.getRoomCode() === null) this.reset();
    });
    const changed = () => this.update();
    subscribeDisplayName(changed);
    locationListeners.add(changed);
  }

  /** 강퇴처럼 연결 상태 알림 없이 나간 게스트를 지웁니다. */
  remove(peerId: string): void {
    if (this.guests.delete(peerId)) this.update();
  }

  private reset(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.guests.clear();
    this.numbers.clear();
    this.received = [];
    this.hostAway = false;
    this.hasBaseline = false;
    this.lastSent = '';
    this.sentAt = -Infinity;
    publish(empty);
  }

  private ensureGuest(id: string): PresencePeer | null {
    if (id === this.link.getClientId()) return null;
    const known = this.guests.get(id);
    if (known) return known;
    if (this.guests.size >= MAX_GUESTS) {
      const stale = [...this.guests.values()].find(guest => guest.away);
      if (!stale) return null;
      this.guests.delete(stale.id);
    }
    const used = new Set([...this.guests.values()].map(guest => guest.number));
    let number = this.numbers.get(id);
    if (number === undefined || used.has(number)) {
      number = 1;
      while (used.has(number)) number++;
    }
    this.numbers.set(id, number);
    const guest: PresencePeer = { id, name: '', number, trackId: null, partId: null, away: false };
    this.guests.set(id, guest);
    return guest;
  }

  private handleMessage(message: P2PMessage): void {
    const host = this.link.getIsHost();
    if (host && message.type === 'state-request') {
      const guest = this.ensureGuest(message.from);
      if (!guest) return;
      // 새 연결이므로 이전 작업 위치를 지우고, 명단을 다시 보냅니다.
      Object.assign(guest, { trackId: null, partId: null, away: false });
      this.lastSent = '';
      this.update();
    } else if (host && message.type === 'presence') {
      const guest = this.guests.get(message.from);
      const data = message.data as Partial<PresencePeer> | null | undefined;
      if (!guest || !data) return;
      Object.assign(guest, { name: normalizeDisplayName(data.name), trackId: readId(data.trackId), partId: readId(data.partId) });
      this.update();
    } else if (!host && message.from === this.link.getHostId()) {
      if (message.type === 'presence-roster') {
        const peers = (message.data as { peers?: unknown } | null | undefined)?.peers;
        if (!Array.isArray(peers)) return;
        this.received = peers.slice(0, MAX_GUESTS + 1).map(readPeer).filter((peer): peer is PresencePeer => peer !== null);
        this.hostAway = false;
        this.publishSnapshot();
      } else if (message.type === 'initial-state') {
        // 연결될 때마다 곡을 받으므로, 이때 내 상태를 다시 알립니다.
        this.hasBaseline = true;
        this.lastSent = '';
        this.update();
      }
    }
  }

  private handleConnection(peerId: string, state: ConnectionState): void {
    if (this.link.getRoomCode() === null) return;
    if (!this.link.getIsHost()) {
      if (peerId !== this.link.getHostId()) return;
      this.hostAway = state !== 'connected';
      this.publishSnapshot();
    } else if (state === 'connected' || state === 'disconnected') {
      const guest = this.ensureGuest(peerId);
      if (!guest) return;
      guest.away = state === 'disconnected';
      this.update();
    } else if (state === 'failed' || state === 'closed') {
      this.remove(peerId);
    }
  }

  private hostRoster(): PresencePeer[] {
    const self: PresencePeer = {
      id: this.link.getClientId(), name: getDisplayName(), number: 0, ...location, away: false,
    };
    return [self, ...[...this.guests.values()].sort((a, b) => a.number - b.number)];
  }

  private publishSnapshot(): void {
    const selfId = this.link.getClientId();
    if (this.link.getIsHost()) {
      publish({ selfId, peers: this.hostRoster().map(peer => ({ ...peer })) });
      return;
    }
    // 호스트를 거쳐 오는 정보이므로, 호스트와 끊긴 동안에는 다른 사람의 위치를 감춥니다.
    publish({
      selfId,
      peers: this.received.map(peer => peer.id === selfId
        ? { ...peer, name: getDisplayName() }
        : { ...peer, away: peer.away || this.hostAway }),
    });
  }

  private update(): void {
    if (this.link.getRoomCode() === null) return;
    this.publishSnapshot();
    if (this.timer !== null) return;
    const wait = this.sentAt + PRESENCE_INTERVAL_MS - Date.now();
    if (wait <= 0) {
      this.send();
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      this.send();
    }, wait);
  }

  private send(): void {
    if (this.link.getRoomCode() === null) return;
    const host = this.link.getIsHost();
    if (!host && !this.hasBaseline) return;
    const data = host ? { peers: this.hostRoster() } : { name: getDisplayName(), ...location };
    const json = JSON.stringify(data);
    if (json === this.lastSent) return;
    this.lastSent = json;
    this.sentAt = Date.now();
    const message: P2PMessage = {
      id: generateUUID(), type: host ? 'presence-roster' : 'presence', from: this.link.getClientId(), timestamp: this.sentAt, data,
    };
    if (host) this.link.broadcastToAll(message);
    else this.link.sendToHost(message);
  }
}
