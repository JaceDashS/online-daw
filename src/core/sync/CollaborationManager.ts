/**
 * CollaborationManager
 * SignalingClient와 WebRTCManager를 통합하여 전체 콜라보레이션 기능을 관리합니다.
 */

import {
  SignalingClient,
  type ServerToClientMessage,
  type SignalingMessage,
} from './SignalingClient';
import { WebRTCManager } from './WebRTCManager';
import { SyncManager } from './SyncManager';
import { notifyRoomChange } from './collaborationSession';
import { getP2PMessageIdentity } from './messageIdentity';
import { generateUUID, getOrCreateClientId } from './utils/uuid';
import { RoomApiError } from './roomApiErrors';
import { PresenceSession } from './presence';
import { getRoomRefusal } from './joinRefusal';
import type { P2PMessage, ConnectionState } from './types/p2p';

const ROOM_UNAVAILABLE_MESSAGE = 'The room code no longer works, so new participants cannot join.';
/** 종료 알림이 데이터 채널로 나갈 때까지 피어 연결을 닫지 않고 기다리는 시간 */
const SESSION_END_FLUSH_MS = 1000;

/**
 * CollaborationManager
 * 호스트와 게스트 모두에서 사용됩니다.
 */
export class CollaborationManager {
  private signalingClient: SignalingClient;
  private webRTCManager: WebRTCManager;
  private syncManager: SyncManager | null = null;
  private presence: PresenceSession;
  private clientId: string;
  private isHost: boolean = false;
  private currentRoomCode: string | null = null;
  private hostId: string | null = null;
  /** 서버가 방 복원을 거절해 룸 코드로 참가할 수 없는 상태. P2P 세션은 유지합니다. */
  private roomUnavailable = false;
  private roomAvailabilityCallbacks: Array<(available: boolean) => void> = [];

  /**
   * 클라이언트 ID 반환
   */
  getClientId(): string {
    return this.clientId;
  }

  // P2P 메시지 콜백
  private p2pMessageCallbacks: Array<(message: P2PMessage) => void> = [];
  
  // 연결 상태 콜백
  private connectionStateCallbacks: Array<(peerId: string, state: ConnectionState) => void> = [];
  private seenP2PMessageIds = new Set<string>();
  private sessionChangeCallbacks: Array<(roomCode: string | null, endMessage?: string) => void> = [];
  
  // P2P 재연결 관련
  private p2pReconnectAttempts: Map<string, number> = new Map();
  private maxP2pReconnectAttempts: number = 3;
  private p2pReconnectTimers: Map<string, number> = new Map();
  private offerTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly offerTimeoutMs = 15000;
  // 一時的な'disconnected'は自然に回復することがあるため、少し待ってから再接続します。
  private disconnectGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly disconnectGraceMs = 5000;
  private kickedParticipants = new Set<string>();

  private get roomCode(): string | null {
    return this.currentRoomCode;
  }

  /** 방에 들어가고 나오는 모든 경로가 이 대입을 거칩니다. */
  private set roomCode(value: string | null) {
    if (value === this.currentRoomCode) return;
    this.currentRoomCode = value;
    notifyRoomChange();
  }

  private dispatchP2PMessage(message: P2PMessage): void {
    const messageId = getP2PMessageIdentity(message);
    if (this.seenP2PMessageIds.has(messageId)) {
      return;
    }
    if (this.seenP2PMessageIds.size > 2000) {
      const firstKey = this.seenP2PMessageIds.values().next().value;
      if (firstKey !== undefined) {
        this.seenP2PMessageIds.delete(firstKey);
      }
    }
    this.seenP2PMessageIds.add(messageId);
    // 방이 없으면 서버가 room-closed를 보낼 수 없어 호스트가 직접 알립니다.
    if (message.type === 'session-end') {
      if (!this.isHost && message.from === this.hostId) {
        this.disconnect();
        this.sessionChangeCallbacks.forEach(cb => cb(null, 'The host has ended the session'));
      }
      return;
    }
    this.p2pMessageCallbacks.forEach(cb => cb(message));
  }

  private createWebRTCManager(isHost: boolean): WebRTCManager {
    const manager = new WebRTCManager(this.clientId, isHost);
    manager.setSignalingCallback((message) => {
      if (this.webRTCManager === manager) this.sendSignalingMessage(message);
    });
    manager.onMessage((message) => {
      if (this.webRTCManager === manager && this.roomCode !== null) this.dispatchP2PMessage(message);
    });
    return manager;
  }

  constructor(serverUrl?: string) {
    this.clientId = getOrCreateClientId();
    this.signalingClient = new SignalingClient(serverUrl);
    this.webRTCManager = this.createWebRTCManager(false);

    // SignalingClient로부터 시그널링 메시지 콜백
    this.signalingClient.onSignalingMessage((message) => {
      this.handleSignalingMessage(message).catch((error) => {
        console.error(`[CollaborationManager] Failed to handle ${message.type}:`, error);
      });
    });

    // 재연결 시 룸 상태 복원 콜백 등록
    this.signalingClient.onRoomRestore(async () => {
      await this.restoreRoomState();
    });

    // SyncManager보다 먼저 구독해 참가 요청을 받으면 명단부터 만듭니다.
    this.presence = new PresenceSession(this);
  }

  /**
   * 호스트: 룸 생성 및 호스팅 시작
   */
  async startHosting(): Promise<string> {
    if (this.isHost) {
      throw new Error('Already hosting');
    }


    const roomCode = await this.signalingClient.registerRoom(this.clientId);
    this.roomCode = roomCode;
    this.isHost = true;
    this.hostId = this.clientId;

    this.webRTCManager.disconnect();
    this.webRTCManager = this.createWebRTCManager(true);
    this.kickedParticipants.clear();

    this.syncManager = new SyncManager(this);

    return roomCode;
  }

  /**
   * 호스트: 조인 허용 활성화
   */
  async allowJoin(duration: number = 60): Promise<void> {
    if (!this.isHost || !this.roomCode) {
      throw new Error('Not hosting');
    }
    if (this.roomUnavailable) {
      throw new Error(ROOM_UNAVAILABLE_MESSAGE);
    }
    await this.signalingClient.allowJoin(this.roomCode, duration);
  }

  /**
   * 호스트: 참가자 강퇴
   */
  async kickParticipant(participantId: string): Promise<void> {
    if (!this.isHost || !this.roomCode) {
      throw new Error('Only host can kick participants');
    }
    
    // 서버에 강퇴 요청. 방이 없으면 P2P 연결만 끊습니다.
    if (!this.roomUnavailable) {
      await this.signalingClient.kickParticipant(this.roomCode, participantId);
    }
    
    // 강퇴한 참가자의 재연결 offer는 받지 않습니다.
    this.kickedParticipants.add(participantId);

    // WebRTC 연결 종료
    this.webRTCManager.removeGuest(participantId);
    this.presence.remove(participantId);
  }

  /**
   * 게스트: 룸 참여
   */
  async joinRoom(roomCode: string): Promise<void> {
    if (this.isHost) {
      throw new Error('Host cannot join room');
    }


    // 룸 정보 조회
    const roomInfo = await this.signalingClient.getRoom(roomCode);
    const refusal = getRoomRefusal(roomInfo);
    if (refusal) throw new Error(refusal);

    this.roomCode = roomCode;
    this.hostId = roomInfo.hostId;

    try {
      // A former host must use a guest transport; each instance owns one bridge.
      this.webRTCManager.disconnect();
      this.webRTCManager = this.createWebRTCManager(false);
      // Signaling registration can fail before a SyncManager is created.
      const hostInfo = await this.signalingClient.joinRoom(roomCode);
      this.syncManager = new SyncManager(this);
      await this.connectToHost(hostInfo.hostId);
    } catch (error) {
      this.roomCode = null;
      this.hostId = null;
      this.syncManager?.disconnect();
      this.syncManager = null;
      this.webRTCManager.disconnect();
      this.signalingClient.disconnect();
      this.clearPeerTimers();
      this.p2pReconnectTimers.forEach(timer => clearTimeout(timer));
      this.p2pReconnectTimers.clear();
      this.p2pReconnectAttempts.clear();
      throw error;
    }
  }

  /**
   * 게스트: 호스트와 P2P 연결
   */
  private async connectToHost(hostId: string): Promise<void> {
    this.clearPeerTimers();

    // Offer 생성
    const offer = await this.webRTCManager.connectToHost(hostId);

    // 전송이 실패해도 재연결이 이어지도록 함수를 먼저 등록합니다.
    // Request initial state when DataChannel opens
    this.webRTCManager.onDataChannelOpen(hostId, () => {
      this.syncManager?.requestInitialState();
    });

    // 호스트 연결 상태 감지
    const currentHostId = this.hostId;
    if (currentHostId) {
      this.webRTCManager.onConnectionStateChange(currentHostId, (state) => {
        this.handleHostState(currentHostId, state);
      });
    }

    // Offer를 시그널링 서버를 통해 전송
    this.sendSignalingMessage({
      type: 'offer',
      from: this.clientId,
      to: hostId,
      data: { sdp: offer }
    });

    // 応答なし: 일정 시간 안에 연결되지 않으면 다음 시도로 넘어갑니다.
    this.offerTimer = setTimeout(() => {
      this.offerTimer = null;
      if (this.webRTCManager.getHostConnectionState() === 'connected') return;
      this.retryHostConnection(hostId);
    }, this.offerTimeoutMs);
  }

  /**
   * 게스트의 호스트 연결 상태. 재시도 중의 끊김은 화면에 'connecting'으로 알리고,
   * 재시도를 모두 쓴 뒤에만 'closed'를 알립니다.
   */
  private handleHostState(hostId: string, state: ConnectionState): void {
    const report = (value: ConnectionState) => this.connectionStateCallbacks.forEach(cb => cb(hostId, value));
    if (state === 'connected') {
      // 재연결 성공: 재시도 횟수 리셋
      this.clearPeerTimers();
      this.clearReconnectTimer(hostId);
      this.p2pReconnectAttempts.delete(hostId);
      report(state);
    } else if (state === 'disconnected') {
      report('connecting');
      this.disconnectGraceTimer ??= setTimeout(() => {
        this.disconnectGraceTimer = null;
        this.retryHostConnection(hostId);
      }, this.disconnectGraceMs);
    } else if (state === 'failed' || state === 'closed') {
      report('connecting');
      this.retryHostConnection(hostId);
    } else {
      report(state);
    }
  }

  private retryHostConnection(hostId: string): void {
    this.attemptP2PReconnect(hostId, 'guest').catch((error) => {
      console.error(`[CollaborationManager] P2P reconnect failed for host ${hostId}:`, error);
    });
  }

  private clearPeerTimers(): void {
    this.clearOfferTimer();
    if (this.disconnectGraceTimer !== null) clearTimeout(this.disconnectGraceTimer);
    this.disconnectGraceTimer = null;
  }

  private clearReconnectTimer(peerId: string): void {
    clearTimeout(this.p2pReconnectTimers.get(peerId));
    this.p2pReconnectTimers.delete(peerId);
  }

  private clearOfferTimer(): void {
    if (this.offerTimer !== null) clearTimeout(this.offerTimer);
    this.offerTimer = null;
  }

  /**
   * 호스트: 게스트와 P2P 연결 (게스트의 offer 수신)
   */
  private async handleGuestOffer(guestId: string, offer: RTCSessionDescriptionInit): Promise<void> {

    // Answer 생성
    const answer = await this.webRTCManager.addGuest(guestId, offer);

    // Answer를 시그널링 서버를 통해 전송
    this.sendSignalingMessage({
      type: 'answer',
      from: this.clientId,
      to: guestId,
      data: { sdp: answer }
    });

    // 게스트 연결 상태 감지
    this.webRTCManager.onConnectionStateChange(guestId, (state) => {
      
      // 연결 상태 콜백 호출
      this.connectionStateCallbacks.forEach(cb => cb(guestId, state));
      
      if (state === 'disconnected' || state === 'failed') {
        // P2P 재연결 시도
        this.attemptP2PReconnect(guestId, 'host').catch((error) => {
          console.error(`[CollaborationManager] P2P reconnect failed for guest ${guestId}:`, error);
        });
      } else if (state === 'connected') {
        // 재연결 성공: 재시도 횟수 리셋
        this.p2pReconnectAttempts.delete(guestId);
        const timer = this.p2pReconnectTimers.get(guestId);
        if (timer) {
          clearTimeout(timer);
          this.p2pReconnectTimers.delete(guestId);
        }
      } else if (state === 'closed') {
        // 완전히 종료된 경우 재연결 시도하지 않음
        this.p2pReconnectAttempts.delete(guestId);
        const timer = this.p2pReconnectTimers.get(guestId);
        if (timer) {
          clearTimeout(timer);
          this.p2pReconnectTimers.delete(guestId);
        }
      }
    });

    // The guest requests its baseline after opening the ordered channel.
  }

  /**
   * 시그널링 메시지 처리
   */
  private async handleSignalingMessage(message: SignalingMessage): Promise<void> {

    // 자신에게 온 메시지만 처리
    if (message.to !== this.clientId) {
      return;
    }

    if (this.isHost) {
      // 호스트: 게스트로부터 offer 받거나 ICE candidate 수신
      if (message.type === 'offer') {
        if (this.kickedParticipants.has(message.from)) return;
        await this.handleGuestOffer(message.from, message.data.sdp!);
      } else if (message.type === 'ice-candidate') {
        await this.webRTCManager.addIceCandidate(message.from, message.data.candidate!);
      }
    } else {
      // 게스트: 호스트로부터 answer 받거나 ICE candidate 수신
      if (message.type === 'answer') {
        await this.webRTCManager.setHostAnswer(message.data.sdp!);
      } else if (message.type === 'ice-candidate') {
        await this.webRTCManager.addIceCandidate(message.from, message.data.candidate!);
      }
    }
  }

  /**
   * 시그널링 메시지 전송
   */
  private sendSignalingMessage(message: Omit<SignalingMessage, 'roomCode' | 'timestamp'>): void {
    if (!this.roomCode) {
      console.warn('[CollaborationManager] Cannot send signaling message: no room code');
      return;
    }

    const signalingMessage: SignalingMessage = {
      type: message.type,
      from: message.from,
      to: message.to,
      roomCode: this.roomCode,
      data: message.data,
      timestamp: Date.now()
    };

    this.signalingClient.sendSignalingMessage(signalingMessage);
  }

  /**
   * 호스트: 게스트에게 메시지 전송
   */
  sendToGuest(guestId: string, message: P2PMessage): void {
    if (!this.isHost) {
      throw new Error('Only host can send to guests');
    }
    this.webRTCManager.sendToGuest(guestId, message);
  }

  /**
   * 호스트: 모든 게스트에게 브로드캐스트
   */
  broadcastToAll(message: P2PMessage): void {
    if (!this.isHost) {
      throw new Error('Only host can broadcast');
    }
    this.webRTCManager.broadcastToAll(message);
  }

  /**
   * 호스트: 다른 게스트에게 브로드캐스트 (자신 제외)
   */
  broadcastToOthers(senderId: string, message: P2PMessage): void {
    if (!this.isHost) {
      throw new Error('Only host can broadcast to others');
    }
    this.webRTCManager.broadcastToOthers(senderId, message);
  }

  /**
   * 게스트: 호스트에게 메시지 전송
   */
  sendToHost(message: P2PMessage): void {
    if (this.isHost) {
      throw new Error('Host cannot send to host');
    }
    this.webRTCManager.sendToHost(message);
  }

  /**
   * P2P 메시지 수신 콜백 등록
   */
  onP2PMessage(callback: (message: P2PMessage) => void): () => void {
    this.p2pMessageCallbacks.push(callback);
    return () => this.offP2PMessage(callback);
  }

  /**
   * P2P 메시지 수신 콜백 제거
   */
  offP2PMessage(callback: (message: P2PMessage) => void): void {
    const index = this.p2pMessageCallbacks.indexOf(callback);
    if (index !== -1) {
      this.p2pMessageCallbacks.splice(index, 1);
    }
  }

  /**
   * 연결 상태 변화 콜백 등록
   */
  onConnectionStateChange(callback: (peerId: string, state: ConnectionState) => void): void {
    this.connectionStateCallbacks.push(callback);
  }

  /**
   * 연결 상태 변화 콜백 제거
   */
  offConnectionStateChange(callback: (peerId: string, state: ConnectionState) => void): void {
    const index = this.connectionStateCallbacks.indexOf(callback);
    if (index !== -1) {
      this.connectionStateCallbacks.splice(index, 1);
    }
  }

  /**
   * 사용자 조작 없이 호스트 세션이 바뀔 때 알립니다. 새 룸 코드 또는 종료(null)
   */
  onSessionChange(callback: (roomCode: string | null, endMessage?: string) => void): () => void {
    this.sessionChangeCallbacks.push(callback);
    return () => {
      this.sessionChangeCallbacks = this.sessionChangeCallbacks.filter(item => item !== callback);
    };
  }

  /**
   * 호스팅 중 룸 코드를 쓸 수 없게 되거나 다시 쓸 수 있게 될 때 알립니다.
   */
  onRoomAvailabilityChange(callback: (available: boolean) => void): () => void {
    this.roomAvailabilityCallbacks.push(callback);
    return () => {
      this.roomAvailabilityCallbacks = this.roomAvailabilityCallbacks.filter(item => item !== callback);
    };
  }

  isRoomUnavailable(): boolean {
    return this.roomUnavailable;
  }

  private setRoomUnavailable(unavailable: boolean): void {
    if (this.roomUnavailable === unavailable) return;
    this.roomUnavailable = unavailable;
    this.roomAvailabilityCallbacks.forEach(cb => cb(!unavailable));
  }

  /**
   * 서버 메시지 수신 콜백 등록 (SignalingClient의 onMessage를 래핑)
   */
  onServerMessage(action: string, callback: (message: ServerToClientMessage) => void): void {
    this.signalingClient.onMessage(action, callback);
  }

  /**
   * 서버 메시지 콜백 제거 (SignalingClient의 offMessage를 래핑)
   */
  offServerMessage(action: string, callback: (message: ServerToClientMessage) => void): void {
    this.signalingClient.offMessage(action, callback);
  }

  /**
   * SignalingClient에 연결 (WebSocket 연결)
   */
  async connect(): Promise<void> {
    await this.signalingClient.connect();
  }

  /**
   * SignalingClient 연결 상태 확인
   */
  get connected(): boolean {
    return this.signalingClient.connected;
  }

  /**
   * 연결 종료
   */
  disconnect(): void {

    if (this.isHost && this.roomCode) {
      // 호스트: 연결이 살아있으면 leave로 삭제가 처리되므로 REST 삭제는 생략
      if (!this.signalingClient.connected && !this.roomUnavailable) {
        this.signalingClient.deleteRoom(this.roomCode).catch((err: Error) => {
          console.error('[CollaborationManager] Failed to delete room:', err);
        });
      }
    }
    // 게스트는 SignalingClient.disconnect()가 자동으로 leave 메시지를 전송

    // Ignore delayed messages from the room while its resources are closing.
    this.roomCode = null;

    // SyncManager가 등록한 구독과 타이머를 먼저 정리합니다.
    this.syncManager?.disconnect();
    this.syncManager = null;

    // WebRTC 연결 종료
    if (this.isHost && this.roomUnavailable) {
      this.endPeerSession();
    } else {
      this.webRTCManager.disconnect();
    }

    // SignalingClient 연결 종료 (게스트는 자동으로 leave 메시지 전송)
    this.signalingClient.disconnect();

    // 상태 초기화
    this.isHost = false;
    this.hostId = null;
    this.roomUnavailable = false;
    // UI listeners belong to the manager; SyncManager removed its own subscriptions above.
    this.seenP2PMessageIds.clear();
    
    // 재연결 타이머 정리
    this.clearPeerTimers();
    this.p2pReconnectTimers.forEach(timer => clearTimeout(timer));
    this.p2pReconnectTimers.clear();
    this.p2pReconnectAttempts.clear();

  }

  private endPeerSession(): void {
    const ending = this.webRTCManager;
    ending.broadcastToAll({ id: generateUUID(), type: 'session-end', from: this.clientId, timestamp: Date.now() });
    this.webRTCManager = this.createWebRTCManager(false);
    setTimeout(() => ending.disconnect(), SESSION_END_FLUSH_MS);
  }

  /**
   * 호스트 여부 확인
   */
  getIsHost(): boolean {
    return this.isHost;
  }

  /**
   * 룸 코드 반환
   */
  getRoomCode(): string | null {
    return this.roomCode;
  }

  /**
   * 호스트 ID 반환
   */
  /**
   * 호스트 방 만료 시각 (epoch ms, 서버 응답 기준). 호스트가 아니거나 알 수 없으면 null
   */
  getRoomExpiresAt(): number | null {
    return this.isHost ? this.signalingClient.getRoomExpiresAt() : null;
  }

    getHostId(): string | null {
    return this.hostId;
  }

  /**
   * 연결된 게스트 목록 반환 (호스트용)
   */
  getConnectedGuests(): string[] {
    if (!this.isHost) {
      return [];
    }
    return this.webRTCManager.getConnectedGuests();
  }

  /**
   * 호스트 연결 상태 반환 (게스트용)
   */
  getHostConnectionState(): ConnectionState | null {
    if (this.isHost) {
      return null;
    }
    return this.webRTCManager.getHostConnectionState();
  }

  /**
   * 게스트 연결 상태 반환 (호스트용)
   */
  getGuestConnectionState(guestId: string): ConnectionState | null {
    if (!this.isHost) {
      return null;
    }
    return this.webRTCManager.getPeerConnectionState(guestId);
  }

  /**
   * 재연결 시 룸 상태 복원
   */
  private async restoreRoomState(): Promise<void> {
    if (!this.roomCode) {
      return;
    }

    if (!this.isHost) {
      try {
        // 게스트: 룸에 다시 조인
        await this.signalingClient.joinRoom(this.roomCode);
      } catch (error) {
        // 조인 허용 시간이 지나면 항상 거절됩니다. P2P 연결은 시그널링 없이 유지되므로 그대로 둡니다.
        console.warn('[CollaborationManager] Could not rejoin signaling; keeping the peer connection:',
          error instanceof Error ? error.message : error);
      }
      return;
    }

    const restoringRoomCode = this.roomCode;
    try {
      // 호스트: 룸에 다시 등록
      // 서버 재시작 시 룸이 없을 수 있으므로 새 룸 생성
      const newRoomCode = await this.signalingClient.registerRoom(this.clientId);
      if (newRoomCode !== this.roomCode) {
        // 룸 코드가 변경되었음 (서버 재시작으로 인한)
        console.warn(`[CollaborationManager] Room code changed after server restart: ${this.roomCode} -> ${newRoomCode}`);
        this.roomCode = newRoomCode;
        // 호스트는 새 룸 코드로 계속 진행 (게스트는 수동으로 새 룸에 조인해야 함)
        this.sessionChangeCallbacks.forEach(cb => cb(newRoomCode));
      }
      this.setRoomUnavailable(false);
    } catch (error) {
      if (error instanceof RoomApiError && (error.status === 409 || error.status === 429)) {
        // 요청을 기다리는 동안 호스팅을 끝냈으면 아무것도 하지 않습니다.
        if (!this.isHost || this.roomCode !== restoringRoomCode) return;
        console.warn(`[CollaborationManager] Room restore was refused: ${error.status} ${error.code ?? ''}`);
        if (this.webRTCManager.getConnectedGuests().length > 0) {
          this.setRoomUnavailable(true);
          return;
        }
        this.roomCode = null; // 없는 방에는 삭제 요청을 보내지 않습니다.
        this.disconnect();
        this.sessionChangeCallbacks.forEach(cb => cb(null, `The room no longer exists. ${error.message}`));
        return;
      }
      // "Room not found" 에러는 서버 재시작으로 인한 것으로 간주
      const errorMessage = error instanceof Error ? error.message : String(error);
      if (errorMessage.includes('Room not found') || errorMessage.includes('404')) {
        console.warn(`[CollaborationManager] Room ${this.roomCode} not found after server restart. Room state cannot be restored.`);
        // 동기화·피어·시그널링을 함께 정리해 사용자가 다시 시작할 수 있게 합니다.
        this.roomCode = null; // 없는 방에는 삭제 요청을 보내지 않습니다.
        this.disconnect();
        this.sessionChangeCallbacks.forEach(cb => cb(null));
        return;
      }
      // 다른 에러는 그대로 throw
      console.error('[CollaborationManager] Failed to restore room state:', error);
      throw error;
    }
  }

  /**
   * P2P 재연결 시도
   * @internal
   */
  async attemptP2PReconnect(peerId: string, role: 'host' | 'guest'): Promise<void> {
    const attempts = this.p2pReconnectAttempts.get(peerId) || 0;

    // 이미 재연결 시도 중이면 스킵
    if (this.p2pReconnectTimers.has(peerId)) {
      return;
    }

    if (attempts >= this.maxP2pReconnectAttempts) {
      console.warn(`[CollaborationManager] Max P2P reconnect attempts reached for ${peerId}`);
      if (role === 'guest' && this.roomCode !== null) {
        // 화면이 호스트 ID를 확인할 수 있도록 알린 뒤 세션을 정리합니다.
        this.connectionStateCallbacks.forEach(cb => cb(peerId, 'closed'));
        this.disconnect();
      }
      return;
    }

    if (role === 'guest') this.clearPeerTimers();
    this.p2pReconnectAttempts.set(peerId, attempts + 1);
    
    // 지수 백오프: 1초, 2초, 4초
    const delay = 1000 * Math.pow(2, attempts);
    
    const manager = this.webRTCManager;
    const roomCode = this.roomCode;
    const timer = window.setTimeout(async () => {
      this.p2pReconnectTimers.delete(peerId);
      
      try {
        if (role === 'host') {
          // 호스트: 게스트의 offer를 기다림 (게스트가 재연결 시도)
          // 여기서는 게스트가 재연결을 시도하도록 기다림
        } else {
          // 게스트: 호스트에게 재연결 시도
          if (!this.hostId) {
            throw new Error('Host ID not available');
          }
          
          this.webRTCManager.disconnect(true);
          await this.connectToHost(this.hostId);
        }
      } catch (error) {
        console.error(`[CollaborationManager] P2P reconnect attempt ${attempts + 1} failed:`, error);
        // 전송 실패는 상태 변화를 만들지 않으므로 같은 세션이면 직접 다음 시도를 예약합니다.
        if (this.webRTCManager === manager && this.roomCode === roomCode) {
          await this.attemptP2PReconnect(peerId, role);
        }
      }
    }, delay);
    
    this.p2pReconnectTimers.set(peerId, timer);
  }
}
