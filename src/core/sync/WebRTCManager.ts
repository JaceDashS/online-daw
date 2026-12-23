/**
 * WebRTCManager
 * WebRTC P2P 연결과 DataChannel 관리를 담당합니다.
 *
 * 호스트와 게스트 모두에서 사용됩니다.
 */

import { encodeTransfer, FrameReceiver } from './messageFrames';
import { generateUUID } from './utils/uuid';
import { showWarning } from '../../utils/toastStore';
import { getIceServers } from './config/iceServers';
import type { SignalingMessage } from './SignalingClient';
import type { P2PMessage, PeerInfo, ConnectionState } from './types/p2p';

type OutboundSignalingMessage = Omit<SignalingMessage, 'roomCode' | 'timestamp'>;
/** `attempt`는 이전 시도의 answer를 가려내는 선택 필드입니다. 이전 클라이언트는 무시합니다. */
type TaggedDescription = RTCSessionDescriptionInit & { attempt?: string };

/**
 * WebRTCManager
 * Star 토폴로지에서 게스트는 호스트를 경유해 통신합니다.
 */
export class WebRTCManager {
  private isHost: boolean;
  private clientId: string;
  private iceServers: RTCConfiguration;
  
  // ホスト接続
  private guestConnections = new Map<string, PeerInfo>();
  
  // ゲスト接続
  private hostConnection: PeerInfo | null = null;
  
  // コールバック
  private messageCallbacks: Array<(message: P2PMessage) => void> = [];
  private connectionGeneration = 0;
  private offerAttempt = '';
  private connectionStateCallbacks: Map<string, Array<(state: ConnectionState) => void>> = new Map();
  private dataChannelOpenCallbacks: Map<string, Array<() => void>> = new Map();
  private pendingIceCandidates: Map<string, RTCIceCandidateInit[]> = new Map();
  private pendingMessages: Map<string, P2PMessage[]> = new Map();
  
  private receivers = new Map<string, FrameReceiver>();
  private versions = new Map<string, number>();
  private outboundFrames = new Map<string, { frames: string[]; next: number }>();
  // 브로드캐스트한 메시지는 피어가 공유하므로 분할 결과도 조건별로 한 번만 만듭니다.
  private encodedFrames = new WeakMap<P2PMessage, Map<string, string[]>>();
  private awaitingSnapshot = new Set<string>();

  // シグナリング
  private signalingCallback?: (message: OutboundSignalingMessage) => void;

  constructor(clientId: string, isHost: boolean = false, iceServers?: RTCConfiguration) {
    this.clientId = clientId;
    this.isHost = isHost;
    this.iceServers = iceServers || getIceServers();
    
  }

  /**
   * 시그널링 메시지 전송 콜백을 등록합니다.
   *
   * SignalingClient가 offer, answer, ICE candidate를 전송할 수 있게 합니다.
   */
  setSignalingCallback(callback: (message: OutboundSignalingMessage) => void): void {
    this.signalingCallback = callback;
  }

  /**
   * 호스트가 offer를 보낸 게스트를 추가합니다.
   */
  async addGuest(guestId: string, offer: RTCSessionDescriptionInit): Promise<RTCSessionDescriptionInit> {
    if (!this.isHost) {
      throw new Error('Only host can add guests');
    }


    // 同じゲストの再接続: 이전 연결의 늦은 이벤트가 새 연결을 지우지 않도록 먼저 정리합니다.
    this.removeGuest(guestId);

    // PeerConnection 생성
    const peerConnection = new RTCPeerConnection(this.iceServers);

    // Peer 정보 저장
    const peerInfo: PeerInfo = {
      id: guestId,
      state: 'connecting',
      connection: peerConnection
    };
    this.awaitingSnapshot.add(guestId);
    this.guestConnections.set(guestId, peerInfo);

    // 게스트가 생성한 DataChannel을 수신합니다.
    peerConnection.ondatachannel = (event) => {
      if (this.guestConnections.get(guestId) !== peerInfo) return;
      const dataChannel = event.channel;
      peerInfo.dataChannel = dataChannel;
      this.setupDataChannel(dataChannel, guestId);
    };

    // ICE candidate를 수집하고 전송합니다.
    peerConnection.onicecandidate = (event) => {
      if (event.candidate && this.signalingCallback) {
        this.signalingCallback({
          type: 'ice-candidate',
          from: this.clientId,
          to: guestId,
          data: { candidate: event.candidate.toJSON() }
        });
      }
    };

    // 연결 상태 변화를 감지합니다.
    peerConnection.onconnectionstatechange = () => {
      if (this.guestConnections.get(guestId) !== peerInfo) return;
      const state = this.mapConnectionState(peerConnection.connectionState);
      peerInfo.state = state;
      
      // コールバック実行
      const callbacks = this.connectionStateCallbacks.get(guestId);
      if (callbacks) {
        callbacks.forEach(cb => cb(state));
      }

      if (state === 'failed' || state === 'closed') {
        this.removeGuest(guestId);
      }
    };

    // Offer를 설정하고 answer를 생성합니다.
    let answer: RTCSessionDescriptionInit;
    try {
      await peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
      await this.flushQueuedIceCandidates(guestId, peerConnection);
      answer = await peerConnection.createAnswer();
      await peerConnection.setLocalDescription(answer);
      await this.waitForIceGatheringComplete(peerConnection);
    } catch (error) {
      if (this.guestConnections.get(guestId) === peerInfo) this.removeGuest(guestId);
      throw error;
    }
    if (this.guestConnections.get(guestId) !== peerInfo) {
      throw new Error('Guest connection was replaced');
    }

    const local = peerConnection.localDescription ?? answer;
    const { attempt } = offer as TaggedDescription;
    return { type: local.type, sdp: local.sdp, ...(attempt && { attempt }) } as TaggedDescription;
  }

  /**
   * 게스트가 호스트와 연결하기 위한 offer를 생성합니다.
   */
  async connectToHost(hostId: string): Promise<RTCSessionDescriptionInit> {
    if (this.isHost) {
      throw new Error('Host cannot connect to host');
    }

    if (this.hostConnection) {
      throw new Error('Already connected to host');
    }


    // PeerConnection 생성
    const peerConnection = new RTCPeerConnection(this.iceServers);
    
    // Peer 정보 저장
    const peerInfo: PeerInfo = {
      id: hostId,
      state: 'connecting',
      connection: peerConnection
    };
    this.hostConnection = peerInfo;

    // 게스트가 initiator로 DataChannel을 생성합니다.
    const dataChannel = peerConnection.createDataChannel('sync', {
      ordered: true,
    });
    peerInfo.dataChannel = dataChannel;
    this.setupDataChannel(dataChannel, hostId);

    // ICE candidate를 수집하고 전송합니다.
    peerConnection.onicecandidate = (event) => {
      if (event.candidate && this.signalingCallback) {
        this.signalingCallback({
          type: 'ice-candidate',
          from: this.clientId,
          to: hostId,
          data: { candidate: event.candidate.toJSON() }
        });
      }
    };

    // 연결 상태 변화를 감지합니다.
    peerConnection.onconnectionstatechange = () => {
      const state = this.mapConnectionState(peerConnection.connectionState);
      peerInfo.state = state;
      
      // コールバック実行
      const callbacks = this.connectionStateCallbacks.get(hostId);
      if (callbacks) {
        callbacks.forEach(cb => cb(state));
      }

      if (state === 'failed' || state === 'closed') {
        this.disconnect(true);
      }
    };

    // Offer 생성
    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);
    await this.waitForIceGatheringComplete(peerConnection);
    if (this.hostConnection !== peerInfo) {
      throw new Error('Host connection was replaced');
    }

    this.offerAttempt = generateUUID();
    const local = peerConnection.localDescription ?? offer;
    return { type: local.type, sdp: local.sdp, attempt: this.offerAttempt } as TaggedDescription;
  }

  /**
   * 게스트가 호스트의 answer를 수신해 설정합니다.
   */
  async setHostAnswer(answer: RTCSessionDescriptionInit): Promise<void> {
    if (this.isHost) {
      throw new Error('Host cannot set host answer');
    }

    if (!this.hostConnection?.connection) {
      throw new Error('Not connected to host');
    }

    const { attempt } = answer as TaggedDescription;
    if ((attempt && attempt !== this.offerAttempt) ||
        this.hostConnection.connection.signalingState !== 'have-local-offer') {
      console.warn('[WebRTCManager] Ignoring a stale answer');
      return;
    }
    await this.hostConnection.connection.setRemoteDescription(new RTCSessionDescription(answer));
    await this.flushQueuedIceCandidates(this.hostConnection.id, this.hostConnection.connection);
  }

  /**
   * 호스트가 게스트의 offer를 받고 answer를 생성합니다.
   */
  async handleGuestOffer(guestId: string, offer: RTCSessionDescriptionInit): Promise<RTCSessionDescriptionInit> {
    return this.addGuest(guestId, offer);
  }

  /**
   * ICE candidate를 추가합니다.
   */
  async addIceCandidate(peerId: string, candidate: RTCIceCandidateInit): Promise<void> {
    const peerInfo = this.isHost 
      ? this.guestConnections.get(peerId)
      : (peerId === this.hostConnection?.id ? this.hostConnection : null);

    if (!peerInfo?.connection) {
      this.queueIceCandidate(peerId, candidate);
      return;
    }

    if (!peerInfo.connection.remoteDescription) {
      this.queueIceCandidate(peerId, candidate);
      return;
    }

    try {
      await peerInfo.connection.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (error) {
      console.error(`[WebRTCManager] Failed to add ICE candidate for peer ${peerId}:`, error);
    }
  }

  private queueIceCandidate(peerId: string, candidate: RTCIceCandidateInit): void {
    const pending = this.pendingIceCandidates.get(peerId) ?? [];
    pending.push(candidate);
    this.pendingIceCandidates.set(peerId, pending);
  }

  private async flushQueuedIceCandidates(peerId: string, connection: RTCPeerConnection): Promise<void> {
    const pending = this.pendingIceCandidates.get(peerId);
    if (!pending?.length) {
      return;
    }

    this.pendingIceCandidates.delete(peerId);
    for (const candidate of pending) {
      try {
        await connection.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (error) {
        console.error(`[WebRTCManager] Failed to add ICE candidate for peer ${peerId}:`, error);
      }
    }
  }

  /**
   * 호스트가 게스트 연결을 제거합니다.
   */
  removeGuest(guestId: string): void {
    if (!this.isHost) {
      throw new Error('Only host can remove guests');
    }

    this.clearTransfer(guestId);
    this.versions.delete(guestId);
    this.pendingMessages.delete(guestId);
    const peerInfo = this.guestConnections.get(guestId);
    if (peerInfo) {
      if (peerInfo.dataChannel) {
        peerInfo.dataChannel.close();
      }
      if (peerInfo.connection) {
        peerInfo.connection.onconnectionstatechange = null;
        peerInfo.connection.onicecandidate = null;
        peerInfo.connection.close();
      }
      this.guestConnections.delete(guestId);
      this.connectionStateCallbacks.delete(guestId);
    }
  }

  /**
   * 호스트가 특정 게스트에게 메시지를 전송합니다.
   */
  sendToGuest(guestId: string, message: P2PMessage): void {
    if (!this.isHost) {
      throw new Error('Only host can send to guests');
    }

    this.deliverToGuest(guestId, structuredClone(message));
  }

  /** `message`는 이후 바뀌지 않는 사본이어야 합니다. */
  private deliverToGuest(guestId: string, message: P2PMessage): void {
    const peerInfo = this.guestConnections.get(guestId);
    if (this.awaitingSnapshot.has(guestId) && message.type === 'change') return;
    if (message.type === 'initial-state') this.awaitingSnapshot.delete(guestId);
    this.queueMessage(guestId, message);
    if (peerInfo?.dataChannel) this.flushPendingMessages(guestId, peerInfo.dataChannel);
  }

  /**
   * 호스트가 보낸 사람을 제외한 다른 게스트에게 메시지를 브로드캐스트합니다.
   */
  broadcastToOthers(senderId: string, message: P2PMessage): void {
    if (!this.isHost) {
      throw new Error('Only host can broadcast to others');
    }

    this.fanOut(message, senderId);
  }

  /**
   * 호스트가 모든 게스트에게 메시지를 브로드캐스트합니다.
   */
  broadcastToAll(message: P2PMessage): void {
    if (!this.isHost) {
      throw new Error('Only host can broadcast to all');
    }

    this.fanOut(message);
  }

  private fanOut(message: P2PMessage, excludedId?: string): void {
    if (!this.guestConnections.size) return;
    const shared = structuredClone(message);
    this.guestConnections.forEach((_peerInfo, guestId) => {
      if (guestId !== excludedId) this.deliverToGuest(guestId, shared);
    });
  }

  /**
   * 게스트가 호스트에게 메시지를 전송합니다.
   */
  sendToHost(message: P2PMessage): void {
    if (this.isHost) {
      throw new Error('Host cannot send to host');
    }

    const id = this.hostConnection?.id ?? 'host';
    this.queueMessage(id, structuredClone(message));
    if (this.hostConnection?.dataChannel) this.flushPendingMessages(id, this.hostConnection.dataChannel);
  }

  /**
   * 모든 피어 메시지의 수신 콜백을 등록합니다.
   */
  onMessage(callback: (message: P2PMessage) => void): void {
    this.messageCallbacks.push(callback);
  }

  /**
   * 연결 상태 변경 콜백을 등록합니다.
   */
  onConnectionStateChange(peerId: string, callback: (state: ConnectionState) => void): void {
    if (!this.connectionStateCallbacks.has(peerId)) {
      this.connectionStateCallbacks.set(peerId, []);
    }
    this.connectionStateCallbacks.get(peerId)!.push(callback);
  }

  /**
   * DataChannel open 콜백을 등록합니다.
   */
  onDataChannelOpen(peerId: string, callback: () => void): void {
    // 이미 연결되어 있으면 즉시 호출합니다.
    const peerInfo = this.isHost 
      ? this.guestConnections.get(peerId)
      : (peerId === this.hostConnection?.id ? this.hostConnection : null);
    
    if (peerInfo?.dataChannel && peerInfo.dataChannel.readyState === 'open') {
      callback();
      return;
    }

    // DataChannel이 열린 뒤 호출되도록 콜백을 저장합니다.
    if (!this.dataChannelOpenCallbacks.has(peerId)) {
      this.dataChannelOpenCallbacks.set(peerId, []);
    }
    this.dataChannelOpenCallbacks.get(peerId)!.push(callback);
  }

  /**
   * 모든 WebRTC 연결을 종료합니다.
   * @param preservePendingMessages - Keep queued edits when reconnecting within the same room.
   */
  disconnect(preservePendingMessages = false): void {
    this.connectionGeneration += 1;
    for (const peerId of this.receivers.keys()) this.clearTransfer(peerId);
    if (!preservePendingMessages) {
      this.pendingMessages.clear();
      // 같은 호스트에 재연결할 때는 협상한 버전을 유지해야 대기 중인 큰 편집을 분할해 보낼 수 있습니다.
      this.versions.clear();
    }
    this.outboundFrames.clear();
    this.awaitingSnapshot.clear();

    if (this.isHost) {
      // 모든 게스트 연결 종료
      this.guestConnections.forEach((_peerInfo, guestId) => {
        this.removeGuest(guestId);
      });
    } else {
      // 호스트 연결 종료
      if (this.hostConnection) {
        if (this.hostConnection.dataChannel) {
          this.hostConnection.dataChannel.close();
        }
        if (this.hostConnection.connection) {
          this.hostConnection.connection.onconnectionstatechange = null;
          this.hostConnection.connection.onicecandidate = null;
          this.hostConnection.connection.close();
        }
        this.hostConnection = null;
      }
    }

    // コールバック初期化
    // Message listeners belong to this manager and survive peer reconnection.
    this.connectionStateCallbacks.clear();
    this.dataChannelOpenCallbacks.clear();
  }

  /**
   * DataChannel을 설정합니다.
   */
  private clearTransfer(peerId: string) {
    this.receivers.get(peerId)?.clear();
    this.receivers.delete(peerId);
    this.outboundFrames.delete(peerId);
    this.awaitingSnapshot.delete(peerId);
  }

  private setupDataChannel(dataChannel: RTCDataChannel, peerId: string): void {
    const generation = this.connectionGeneration;
    if (!this.isHost && peerId !== 'host' && this.pendingMessages.has('host')) {
      this.pendingMessages.set(peerId, [...this.pendingMessages.get('host')!, ...(this.pendingMessages.get(peerId) ?? [])]);
      this.pendingMessages.delete('host');
    }
    this.receivers.get(peerId)?.clear();
    let recovering = false;
    const receiver = new FrameReceiver(() => {
      if (recovering) return;
      recovering = true;
      showWarning('Collaboration transfer interrupted. Restoring the project from the host.');
      if (this.isHost) {
        this.messageCallbacks.forEach(cb => cb({ id: generateUUID(), type: 'state-request',
          protocolVersion: 3, from: peerId, timestamp: Date.now() }));
        recovering = false;
      } else {
        this.sendToHost({ type: 'state-request', id: generateUUID(), protocolVersion: 3,
          from: this.clientId, timestamp: Date.now() });
      }
    });
    this.receivers.set(peerId, receiver);
    const isCurrent = () => generation === this.connectionGeneration && this.receivers.get(peerId) === receiver;
    dataChannel.bufferedAmountLowThreshold = 64 * 1024;
    dataChannel.onbufferedamountlow = () => {
      if (isCurrent()) this.flushPendingMessages(peerId, dataChannel);
    };
    dataChannel.onopen = () => {
      if (!isCurrent()) return;

      // DataChannel open 콜백 호출
      const callbacks = this.dataChannelOpenCallbacks.get(peerId);
      if (callbacks) {
        callbacks.forEach(cb => {
          try {
            cb();
          } catch (error) {
            console.error(`[WebRTCManager] Error in dataChannelOpen callback for ${peerId}:`, error);
          }
        });
      }

      this.flushPendingMessages(peerId, dataChannel);
    };

    dataChannel.onclose = () => {
      receiver.clear();
      if (this.receivers.get(peerId) !== receiver) return;
      this.clearTransfer(peerId);
      if (this.isHost) this.awaitingSnapshot.add(peerId);
      
      // DataChannel이 닫히면 연결 상태를 disconnected로 갱신합니다.
      const peerInfo = this.isHost 
        ? this.guestConnections.get(peerId)
        : (peerId === this.hostConnection?.id ? this.hostConnection : null);
      
      if (peerInfo && peerInfo.state !== 'closed') {
        peerInfo.state = 'disconnected';
        const callbacks = this.connectionStateCallbacks.get(peerId);
        if (callbacks) {
          callbacks.forEach(cb => cb('disconnected'));
        }
      }
    };

    dataChannel.onerror = (error) => {
      console.error(`[WebRTCManager] DataChannel error with ${peerId}:`, error);
    };

    dataChannel.onmessage = (event) => {
      if (!isCurrent()) return;
      try {
        const message = receiver.receive(event.data);
        if (!message) return;
        if (message.type === 'state-request' || message.type === 'initial-state') {
          this.versions.set(peerId, message.protocolVersion ?? 1);
        }
        if (message.type === 'initial-state') recovering = false;
        if (recovering && message.type === 'change') return;
        if (message.type === 'error') {
          showWarning('Collaboration transfer failed. Update both peers and reconnect.');
          return;
        }

        this.messageCallbacks.forEach(cb => cb(message));
      } catch (error) {
        console.error(`[WebRTCManager] Failed to parse message from ${peerId}:`, error, {
          rawData: event.data
        });
      }
    };
  }

  /**
   * RTCPeerConnectionState를 내부 ConnectionState로 변환합니다.
   */
  private mapConnectionState(state: RTCPeerConnectionState): ConnectionState {
    switch (state) {
      case 'new':
        return 'new';
      case 'connecting':
        return 'connecting';
      case 'connected':
        return 'connected';
      case 'disconnected':
        return 'disconnected';
      case 'failed':
        return 'failed';
      case 'closed':
        return 'closed';
      default:
        return 'new';
    }
  }

  private queueMessage(peerId: string, message: P2PMessage): void {
    const pending = this.pendingMessages.get(peerId) ?? [];
    pending.push(message);
    this.pendingMessages.set(peerId, pending);
  }

  private encode(message: P2PMessage, limit: number | undefined, capable: boolean): string[] {
    let variants = this.encodedFrames.get(message);
    if (!variants) this.encodedFrames.set(message, variants = new Map());
    const key = `${limit}:${capable}`;
    let frames = variants.get(key);
    if (!frames) variants.set(key, frames = encodeTransfer(message, limit, capable));
    return frames;
  }

  private flushPendingMessages(peerId: string, dataChannel: RTCDataChannel): void {
    const pending = this.pendingMessages.get(peerId);
    if (!pending?.length || dataChannel.readyState !== 'open') {
      return;
    }

    let processed = 0;
    while (processed < pending.length && !(dataChannel.bufferedAmount > 256 * 1024)) {
      const message = pending[processed];
      let payload: string | undefined;
      try {
        let batch = this.outboundFrames.get(peerId);
        if (!batch) {
          const connection = this.isHost ? this.guestConnections.get(peerId)?.connection : this.hostConnection?.connection;
          try {
            batch = { frames: this.encode(message, connection?.sctp?.maxMessageSize,
              (this.versions.get(peerId) ?? 1) >= 3), next: 0 };
          } catch (error) {
            showWarning(error instanceof Error ? error.message : 'Collaboration transfer failed.');
            if (message.type === 'initial-state') this.awaitingSnapshot.add(peerId);
            dataChannel.send(JSON.stringify({ type: 'error', from: this.clientId, id: generateUUID(), timestamp: Date.now() }));
            throw error;
          }
          this.outboundFrames.set(peerId, batch);
        }
        while (batch.next < batch.frames.length && dataChannel.bufferedAmount <= 256 * 1024) {
          payload = batch.frames[batch.next];
          dataChannel.send(payload);
          batch.next++;
        }
        if (batch.next < batch.frames.length) break;
      } catch (error) {
        if (dataChannel.readyState !== 'open') break; // Retry this message after reconnect.
        console.error(`[WebRTCManager] Dropping unsendable message to ${peerId}:`, {
          type: message.type, bytes: payload === undefined ? null : new TextEncoder().encode(payload).byteLength,
        }, error);
      }
      this.outboundFrames.delete(peerId);
      processed++;
    }
    pending.splice(0, processed);
    if (!pending.length) this.pendingMessages.delete(peerId);
  }
  /**
   * ICE gathering이 완료될 때까지 기다립니다. 타임아웃을 포함합니다.
   */
  private async waitForIceGatheringComplete(peerConnection: RTCPeerConnection): Promise<void> {
    if (peerConnection.iceGatheringState === 'complete') {
      return;
    }

    await new Promise<void>((resolve) => {
      const timeout = globalThis.setTimeout(() => {
        peerConnection.removeEventListener('icegatheringstatechange', onStateChange);
        resolve();
      }, 2000);

      const onStateChange = () => {
        if (peerConnection.iceGatheringState === 'complete') {
          globalThis.clearTimeout(timeout);
          peerConnection.removeEventListener('icegatheringstatechange', onStateChange);
          resolve();
        }
      };

      peerConnection.addEventListener('icegatheringstatechange', onStateChange);
    });
  }

  /**
   * 호스트가 연결된 게스트 목록을 조회합니다.
   */
  getConnectedGuests(): string[] {
    if (!this.isHost) {
      return [];
    }
    return Array.from(this.guestConnections.entries())
      .filter(([, peerInfo]) => peerInfo.state === 'connected')
      .map(([guestId]) => guestId);
  }

  /**
   * 게스트가 호스트 연결 상태를 조회합니다.
   */
  getHostConnectionState(): ConnectionState | null {
    if (this.isHost) {
      return null;
    }
    return this.hostConnection?.state || null;
  }

  /**
   * 특정 peer의 연결 상태를 조회합니다.
   */
  getPeerConnectionState(peerId: string): ConnectionState | null {
    if (this.isHost) {
      const peerInfo = this.guestConnections.get(peerId);
      return peerInfo?.state || null;
    } else {
      if (peerId === this.hostConnection?.id) {
        return this.hostConnection.state || null;
      }
      return null;
    }
  }
}
