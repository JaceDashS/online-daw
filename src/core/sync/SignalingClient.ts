/**
 * SignalingClient
 * 서버와의 WebSocket 연결 및 시그널링 메시지 처리를 담당합니다.
 */

import { getOrCreateClientId } from './utils/uuid';
import { getTransport } from '../../transport';
import type { ITransport, IWebSocket } from '../../transport';
import { buildApiUrl, buildWebSocketUrl } from '../../utils/apiConfig';
import { refreshJaceSession, withJaceAuth } from '../auth/jaceSession';
import { readRoomApiError, RoomApiError } from './roomApiErrors';
import { JoinRejectedError } from './joinRefusal';
import { clearHostRoom, clearHostRoomIfMatches, loadHostRoom, saveHostRoom } from './hostTokenStore';

/**
 * 상세 로그 출력 여부 확인
 */
const isVerboseLogging = (): boolean => {
  const viteEnv = import.meta.env as unknown as Record<string, string | undefined> | undefined;
  const nodeProcess = (globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } }).process;
  return (viteEnv?.LOG_VERBOSE ?? nodeProcess?.env?.LOG_VERBOSE) === 'true';
};

/**
 * 상세 로그 출력 헬퍼
 */
const verboseLog = (message: string, ...args: unknown[]): void => {
  if (isVerboseLogging()) {
    console.log(`[SignalingClient] ${message}`, ...args);
  }
};

/**
 * 시그널링 메시지 타입 (WebRTC용)
 */
export interface SignalingMessage {
  type: 'offer' | 'answer' | 'ice-candidate';
  from: string;
  to: string;
  roomCode: string;
  data: {
    sdp?: RTCSessionDescriptionInit;
    candidate?: RTCIceCandidateInit;
  };
  timestamp: number;
}

/**
 * 서버 → 클라이언트 메시지
 */
export interface ServerToClientMessage {
  action: 'connected' | 'registered' | 'joined' | 'signaling' | 'error' | 'room-closed' | 'kicked' | 'allow-join-expired' | 'room-expiring' | 'room-session-expired' | 'participant-joined' | 'participant-left';
  roomCode?: string;
  clientId?: string;
  data?: {
    status?: string;
    hostId?: string;
    participantId?: string;
    participantCount?: number;
    minutesLeft?: number;
    roomCreatedAt?: number;
    type?: 'offer' | 'answer' | 'ice-candidate';
    from?: string;
    sdp?: RTCSessionDescriptionInit;
    candidate?: RTCIceCandidateInit;
    [key: string]: unknown;
  };
  error?: string;
  timestamp?: number;
}

/**
 * 룸 정보
 */
export interface RoomInfo {
  success: boolean;
  roomCode: string;
  hostId: string;
  status: 'active' | 'expired';
  allowJoin: boolean;
  allowJoinExpiresAt: number | null;
  participantCount: number;
  maxParticipants: number;
  createdAt: number;
  expiresAt: number;
  error?: string;
}

/**
 * 호스트 정보
 */
export interface HostInfo {
  hostId: string;
  roomCode: string;
}

/**
 * 호스트 토큰으로 기존 방 재등록이 거절됨 (새 방 생성으로 대체)
 */
class RoomRegistrationRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoomRegistrationRejectedError';
  }
}

/**
 * SignalingClient 클래스
 */
export class SignalingClient {
  private transport: ITransport;
  private ws: IWebSocket | null = null;
  private clientId: string;
  private roomCode: string | null = null;
  /**
   * 호스트 토큰: 새 방을 만들 때 한 번만 받는다.
   * 방 재등록·삭제·조인 허용·강퇴에 Authorization: Bearer로 사용한다.
   * 같은 탭의 새로고침에 대비해 sessionStorage에도 보관한다(hostTokenStore). URL이나 로그에 넣지 않는다.
   */
  private hostToken: string | null = null;
  /** 호스트 방 만료 시각 (epoch ms). 서버 응답의 expiresAt을 그대로 쓴다. 알 수 없으면 null */
  private roomExpiresAt: number | null = null;
  private isConnected: boolean = false;
  private reconnectAttempts: number = 0;
  private maxReconnectAttempts: number = 5;
  private reconnectDelay: number = 1000; // 1초
  private reconnectTimer: number | null = null;
  private signalingCallbacks: Array<(message: SignalingMessage) => void> = [];
  private messageCallbacks: Map<string, Array<(message: ServerToClientMessage) => void>> = new Map();
  
  // 재연결 시 룸 상태 복원 콜백
  private roomRestoreCallbacks: Array<() => Promise<void>> = [];
  
  // 중복 연결 방지: 연결 중인 Promise 저장
  private connectingPromise: Promise<void> | null = null;
  private cancelConnection: (() => void) | null = null;
  private reconnectEnabled = true;

  constructor(_serverUrl?: string) {
    // Transport 인스턴스 가져오기 (플랫폼 자동 감지)
    this.transport = getTransport();
    
    // 모든 API 요청은 apiConfig의 buildApiUrl() 및 buildWebSocketUrl()로 생성됨
    // ({VITE_API_URL}/online-sequencer/..., wss://.../online-sequencer/signaling)
    
    this.clientId = getOrCreateClientId();
  }

  /**
   * WebSocket 연결
   */
  async connect(): Promise<void> {
    if (this.connectingPromise) return this.connectingPromise;
    if (this.connected) return;
    const wsUrl = buildWebSocketUrl('/signaling', { clientId: this.clientId });
    this.reconnectEnabled = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    let active = true;
    let settled = false;
    let socket: IWebSocket | null = null;
    let resolveOpen!: () => void;
    let rejectOpen!: (error: Error) => void;
    const pending = new Promise<void>((resolve, reject) => {
      resolveOpen = resolve;
      rejectOpen = reject;
    });
    this.connectingPromise = pending;
    const settle = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (this.connectingPromise === pending) this.connectingPromise = null;
      if (error) rejectOpen(error);
      else resolveOpen();
    };
    const stop = (error: Error, reconnect: boolean) => {
      if (!active) return;
      active = false;
      settle(error);
      if (this.ws === socket) this.ws = null;
      this.isConnected = false;
      if (this.cancelConnection === cancel) this.cancelConnection = null;
      socket?.close();
      if (reconnect && this.reconnectEnabled && this.reconnectAttempts < this.maxReconnectAttempts) {
        this.scheduleReconnect();
      }
    };
    const cancel = () => stop(new Error('WebSocket connection canceled'), false);
    this.cancelConnection = cancel;
    const timeout = setTimeout(() => {
      stop(new Error('WebSocket connection timeout: Unable to connect to server. Please check your connection and try again.'), true);
    }, 10000);
    const open = () => {
      if (!active || settled) return;
      this.isConnected = true;
      this.reconnectAttempts = 0;
      settle();
      if (this.roomCode) {
        this.restoreRoomState().catch(error => console.error('[SignalingClient] Failed to restore room state:', error));
      }
    };
    // The deadline settles pending even while the platform is still creating a socket.
    void Promise.resolve().then(() => this.transport.connectWebSocket(wsUrl)).then(created => {
      if (!active) { created.close(); return; }
      socket = created;
      this.ws = created;
      created.onopen = open;
      created.onmessage = event => {
        if (!active) return;
        try {
          this.handleMessage(JSON.parse(event.data) as ServerToClientMessage);
        } catch (error) {
          console.error('[SignalingClient] Error parsing message:', error);
        }
      };
      created.onerror = () => stop(new Error('WebSocket connection failed. Please check your connection and try again.'), true);
      created.onclose = () => stop(new Error('WebSocket closed before connection completed'), true);
      if (created.readyState === 1) open();
      else if (created.readyState !== 0) stop(new Error('WebSocket closed before connection completed'), true);
    }, error => {
      stop(error instanceof Error ? error : new Error('Failed to create WebSocket connection'), true);
    });
    return pending;
  }

  /**
   * 재연결 스케줄링
   */
  private scheduleReconnect(): void {
    if (!this.reconnectEnabled || this.reconnectTimer !== null) {
      return; // 이미 스케줄됨
    }

    this.reconnectAttempts++;
    const delay = this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1); // 지수 백오프
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.reconnectEnabled) return;
      this.connect().catch((error) => {
        console.error('[SignalingClient] Reconnect failed:', error);
      });
    }, delay);
  }

  /**
   * 서버 메시지 처리
   */
  private handleMessage(message: ServerToClientMessage): void {
    verboseLog(`Handling message action: ${message.action}`, message);

    // 방이 종료·만료되면 보관한 호스트 토큰은 더 이상 쓸 수 없다
    if (message.action === 'room-closed' || message.action === 'room-session-expired') {
      clearHostRoomIfMatches(message.roomCode);
      if (message.roomCode && message.roomCode === this.roomCode) {
        this.hostToken = null;
        this.roomExpiresAt = null;
      }
    }
    
    // 특정 액션에 대한 콜백 호출
    const callbacks = this.messageCallbacks.get(message.action);
    if (callbacks) {
      // 실행 중 함수를 해제해도 다음 함수를 건너뛰지 않도록 복사본을 순회합니다.
      [...callbacks].forEach(callback => callback(message));
    }

    // 시그널링 메시지 처리
    if (message.action === 'signaling' && message.data) {
      const signalingMessage: SignalingMessage = {
        type: message.data.type!,
        from: message.data.from!,
        to: this.clientId,
        roomCode: message.roomCode!,
        data: {
          sdp: message.data.sdp,
          candidate: message.data.candidate
        },
        timestamp: message.timestamp || Date.now()
      };

      this.signalingCallbacks.forEach(callback => callback(signalingMessage));
    }

    // 에러 처리
    if (message.action === 'error') {
      console.error('[SignalingClient] Server error:', message.error);
    }
  }

  /**
   * 룸 상태 복원 (재연결 시)
   */
  private async restoreRoomState(): Promise<void> {
    if (!this.roomCode) {
      return;
    }

    // 룸 상태 복원 콜백 실행
    for (const callback of this.roomRestoreCallbacks) {
      try {
        await callback();
      } catch (error) {
        console.error('[SignalingClient] Room restore callback failed:', error);
      }
    }
  }

  /**
   * 룸 상태 복원 콜백 등록
   */
  onRoomRestore(callback: () => Promise<void>): void {
    this.roomRestoreCallbacks.push(callback);
  }

  /**
   * 룸 상태 복원 콜백 제거
   */
  offRoomRestore(callback: () => Promise<void>): void {
    const index = this.roomRestoreCallbacks.indexOf(callback);
    if (index > -1) {
      this.roomRestoreCallbacks.splice(index, 1);
    }
  }

  /**
   * 룸 생성 (호스트)
   */
  async registerRoom(hostId: string): Promise<string> {    
    const OPEN = 1; // WebSocket.OPEN 상수
    // WebSocket 연결 확인
    if (!this.isConnected || !this.ws || this.ws.readyState !== OPEN) {
      await this.connect();
    }

    // REST API로 룸 생성 (타임아웃 처리)
    // 기존 호스트 토큰이 있으면 같은 방 재등록을 시도하고, 거절되면 새 방을 만든다.
    let roomCode: string;
    try {
      // 새로고침 뒤에는 메모리 토큰이 없으므로 같은 탭에 보관한 토큰을 사용한다 (자동 복구는 하지 않음)
      if (!this.hostToken) {
        this.hostToken = loadHostRoom(hostId)?.hostToken ?? null;
      }
      roomCode = await this.requestRoomRegistrationWithCsrfRetry(hostId, this.hostToken);
    } catch (err) {
      if (this.hostToken && err instanceof RoomRegistrationRejectedError) {
        this.hostToken = null;
        clearHostRoom();
        roomCode = await this.requestRoomRegistrationWithCsrfRetry(hostId, null);
      } else {
        throw err;
      }
    }

    // WebSocket으로 룸 등록
    this.roomCode = roomCode;
    // 계약: register의 data.hostToken으로 호스트 소유권을 증명한다 (30-app-contract.md Register Host)
    const registerMessage = {
      action: 'register',
      roomCode,
      clientId: this.clientId,
      data: {
        role: 'host',
        hostToken: this.hostToken ?? undefined
      }
    };
    // hostToken은 로그에 남기지 않는다
    verboseLog('Sending register message:', JSON.stringify({ ...registerMessage, data: { role: 'host', hostToken: registerMessage.data.hostToken ? '[redacted]' : undefined } }, null, 2));

    // 등록 확인 대기
    await this.sendAndAwait(registerMessage, 'registered', roomCode,
      message => message.roomCode === roomCode,
      'Registration timeout: Server did not respond within 5 seconds. Please check your connection and try again.',
      'Registration failed');
    return roomCode;
  }

  /**
   * 수신 함수를 등록한 뒤 요청을 보내고, 성공 응답이나 서버의 error를 5초까지 기다립니다.
   */
  private sendAndAwait(
    request: object,
    successAction: 'registered' | 'joined',
    roomCode: string,
    accepts: (message: ServerToClientMessage) => boolean,
    timeoutMessage: string,
    failureMessage: string,
  ): Promise<ServerToClientMessage> {
    return new Promise((resolve, reject) => {
      const finish = () => {
        clearTimeout(timeout);
        this.offMessage(successAction, onSuccess);
        this.offMessage('error', onError);
      };
      const onSuccess = (message: ServerToClientMessage) => {
        if (!accepts(message)) return;
        finish();
        resolve(message);
      };
      // error에는 roomCode가 없을 수 있습니다.
      const onError = (message: ServerToClientMessage) => {
        if (message.roomCode && message.roomCode !== roomCode) return;
        finish();
        reject(new Error(message.error || failureMessage));
      };
      const timeout = setTimeout(() => {
        finish();
        reject(new Error(timeoutMessage));
      }, 5000);

      this.onMessage(successAction, onSuccess);
      this.onMessage('error', onError);
      try {
        this.sendWebSocketMessage(request);
      } catch (error) {
        finish();
        reject(error);
      }
    });
  }

  /**
   * 방 등록 요청. 403 CSRF_VALIDATION_FAILED이면 세션을 다시 확인하고 한 번만 재시도한다.
   *
   * 계약상 이 경우 방이 만들어지지 않으므로 재시도로 방이 중복 생성되지 않는다.
   * 세션이 만료됐으면 재시도는 비로그인 요청(쿠키·CSRF 없음)으로 나간다.
   */
  private async requestRoomRegistrationWithCsrfRetry(hostId: string, hostToken: string | null): Promise<string> {
    try {
      return await this.requestRoomRegistration(hostId, hostToken);
    } catch (err) {
      if (!(err instanceof RoomApiError) || err.code !== 'CSRF_VALIDATION_FAILED') {
        throw err;
      }
      await refreshJaceSession();
      return await this.requestRoomRegistration(hostId, hostToken);
    }
  }

  /**
   * POST /online-sequencer/rooms
   * 성공 시 roomCode를 반환하고, 응답의 hostToken을 보관한다.
   */
  private async requestRoomRegistration(hostId: string, hostToken: string | null): Promise<string> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10초 타임아웃

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (hostToken) {
        headers.Authorization = `Bearer ${hostToken}`;
      }
      const response = await this.transport.request(withJaceAuth({
        url: buildApiUrl('/rooms'),
        method: 'POST',
        headers,
        body: JSON.stringify({ hostId }),
        signal: controller.signal
      }));

      clearTimeout(timeoutId);

      if (!response.ok) {
        const error = await readRoomApiError(response, 'Failed to create room');
        console.error('[SignalingClient] Room creation failed:', response.status, error.code ?? '');
        if (hostToken && [401, 403, 404].includes(response.status) && error.code !== 'CSRF_VALIDATION_FAILED') {
          throw new RoomRegistrationRejectedError(error.message);
        }
        throw error;
      }

      const data = (await response.json()) as { roomCode?: string; hostToken?: string | null; expiresAt?: number };
      if (!data.roomCode) {
        throw new Error('Room creation failed: roomCode not returned');
      }
      // 새 방에서만 토큰 원문이 온다. 재등록 응답의 hostToken=null은 기존 토큰을 덮어쓰지 않는다.
      if (typeof data.hostToken === 'string' && data.hostToken) {
        this.hostToken = data.hostToken;
      }
      const previous = loadHostRoom(hostId);
      const expiresAt = typeof data.expiresAt === 'number' && Number.isFinite(data.expiresAt)
        ? data.expiresAt
        : previous?.roomCode === data.roomCode ? previous.expiresAt : null;
      this.roomExpiresAt = expiresAt;
      if (this.hostToken) {
        saveHostRoom({ hostId, roomCode: data.roomCode, hostToken: this.hostToken, expiresAt });
      }
      return data.roomCode;
    } catch (err) {
      clearTimeout(timeoutId);
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('Server did not respond. Please check your connection and try again.');
      }
      throw err;
    }
  }

  /**
   * 호스트로 등록한 방의 만료 시각 (epoch ms). 알 수 없으면 null
   */
  getRoomExpiresAt(): number | null {
    return this.roomExpiresAt;
  }

  /**
   * 호스트 전용 요청의 Authorization 헤더
   */
  private getHostAuthHeaders(): Record<string, string> {
    return this.hostToken ? { Authorization: `Bearer ${this.hostToken}` } : {};
  }

  /**
   * 룸 정보 조회
   */
  async getRoom(roomCode: string): Promise<RoomInfo> {
    const response = await this.transport.request(withJaceAuth({
      url: buildApiUrl(`/rooms/${roomCode}`),
      method: 'GET',
      headers: {
        'x-client-id': this.clientId
      }
    }));

    if (!response.ok) {
      throw await readRoomApiError(response, 'Failed to get room');
    }

    return (await response.json()) as RoomInfo;
  }

  /**
   * 조인 허용 활성화 (호스트)
   */
  async allowJoin(roomCode: string, duration: number = 60): Promise<void> {
    const safeDuration = Math.min(3600, Math.max(1, Math.round(Number.isFinite(duration) ? duration : 60)));
    const response = await this.transport.request(withJaceAuth({
      url: buildApiUrl(`/rooms/${roomCode}/allow-join`),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...this.getHostAuthHeaders()
      },
      body: JSON.stringify({ duration: safeDuration })
    }));

    if (!response.ok) {
      throw await readRoomApiError(response, 'Failed to allow join');
    }
  }

  /**
   * 룸 참여 (참가자)
   */
  async joinRoom(roomCode: string): Promise<HostInfo> {
    const OPEN = 1; // WebSocket.OPEN 상수
    // WebSocket 연결 확인
    if (!this.isConnected || !this.ws || this.ws.readyState !== OPEN) {
      await this.connect();
    }

    // 룸 정보 확인
    const roomInfo = await this.getRoom(roomCode);
    
    if (!roomInfo.success) {
      throw new Error(roomInfo.error || 'Room not found');
    }

    if (!roomInfo.allowJoin) {
      throw new Error('Room is not accepting new participants');
    }

    // WebSocket으로 룸 조인
    this.roomCode = roomCode;
    const joinMessage = {
      action: 'join',
      roomCode,
      clientId: this.clientId,
      data: {
        role: 'participant'
      }
    };
    verboseLog('Sending join message:', JSON.stringify(joinMessage, null, 2));

    // 조인 확인 대기
    const joined = await this.sendAndAwait(joinMessage, 'joined', roomCode,
      message => message.roomCode === roomCode && !!message.data?.hostId,
      'Join timeout', 'Join failed')
      .catch((error: unknown) => {
        if (!(error instanceof Error) || error.message === 'Join timeout') throw error;
        throw new JoinRejectedError(error.message, roomInfo);
      });
    return { hostId: joined.data!.hostId!, roomCode };
  }

  /**
   * 참가자 강퇴 (호스트)
   */
  async kickParticipant(roomCode: string, participantId: string): Promise<void> {
    const response = await this.transport.request(withJaceAuth({
      url: buildApiUrl(`/rooms/${roomCode}/kick`),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...this.getHostAuthHeaders()
      },
      body: JSON.stringify({ participantId })
    }));

    if (!response.ok) {
      throw await readRoomApiError(response, 'Failed to kick participant');
    }
  }

  /**
   * 룸 삭제 (호스트)
   */
  async deleteRoom(roomCode: string): Promise<void> {    
    const token = this.hostToken;
    const response = await this.transport.request(withJaceAuth({
      url: buildApiUrl(`/rooms/${roomCode}`),
      method: 'DELETE',
      headers: {
        ...this.getHostAuthHeaders()
      }
    }));

    if (!response.ok) {
      const error = await readRoomApiError(response, 'Failed to delete room');
      console.error('[SignalingClient] Room deletion failed:', response.status, error.code ?? '');
      throw error;
    }    
    // 요청을 기다리는 동안 새 세션이 시작됐으면 그 상태를 지우지 않습니다.
    if (this.hostToken !== token || (this.roomCode !== null && this.roomCode !== roomCode)) return;
    // 룸 코드·호스트 토큰 초기화
    this.roomCode = null;
    this.hostToken = null;
    this.roomExpiresAt = null;
    clearHostRoom();
  }

  /**
   * 시그널링 메시지 전송
   */
  sendSignalingMessage(message: SignalingMessage): void {
    const OPEN = 1; // WebSocket.OPEN 상수
    if (!this.ws || this.ws.readyState !== OPEN) {
      throw new Error('WebSocket is not connected');
    }

    this.sendWebSocketMessage({
      action: 'signaling',
      roomCode: message.roomCode,
      clientId: this.clientId,
      data: {
        type: message.type,
        to: message.to,
        sdp: message.data.sdp,
        candidate: message.data.candidate
      }
    });
  }

  /**
   * 시그널링 메시지 수신 콜백 등록
   */
  onSignalingMessage(callback: (message: SignalingMessage) => void): void {
    this.signalingCallbacks.push(callback);
  }

  /**
   * 시그널링 메시지 콜백 제거
   */
  offSignalingMessage(callback: (message: SignalingMessage) => void): void {
    const index = this.signalingCallbacks.indexOf(callback);
    if (index > -1) {
      this.signalingCallbacks.splice(index, 1);
    }
  }

  /**
   * 서버 메시지 수신 콜백 등록
   */
  onMessage(action: string, callback: (message: ServerToClientMessage) => void): void {
    if (!this.messageCallbacks.has(action)) {
      this.messageCallbacks.set(action, []);
    }
    this.messageCallbacks.get(action)!.push(callback);
  }

  /**
   * 서버 메시지 콜백 제거
   */
  offMessage(action: string, callback: (message: ServerToClientMessage) => void): void {
    const callbacks = this.messageCallbacks.get(action);
    if (callbacks) {
      const index = callbacks.indexOf(callback);
      if (index > -1) {
        callbacks.splice(index, 1);
      }
    }
  }

  /**
   * WebSocket 메시지 전송
   */
  private sendWebSocketMessage(message: unknown): void {
    const OPEN = 1; // WebSocket.OPEN 상수
    if (!this.ws || this.ws.readyState !== OPEN) {
      console.error('[SignalingClient] WebSocket is not connected, readyState:', this.ws?.readyState);
      throw new Error('WebSocket is not connected');
    }

    const messageStr = JSON.stringify(message);
    // hostToken은 로그에 남기지 않는다
    verboseLog('Sending WebSocket message:', messageStr.replace(/"hostToken":"[^"]*"/g, '"hostToken":"[redacted]"'));
    this.ws.send(messageStr);
  }

  /**
   * 연결 종료
   */
  disconnect(): void {
    this.reconnectEnabled = false;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.roomCode && this.connected) {
      // 룸 나가기 메시지 전송
      this.sendWebSocketMessage({
        action: 'leave',
        roomCode: this.roomCode,
        clientId: this.clientId
      });
    }

    this.cancelConnection?.();
    this.cancelConnection = null;
    this.ws = null;

    this.isConnected = false;
    this.roomCode = null;
    this.hostToken = null;
    this.roomExpiresAt = null;
    clearHostRoom();
  }

  /**
   * 현재 연결 상태
   */
  get connected(): boolean {
    const OPEN = 1; // WebSocket.OPEN 상수
    return this.isConnected && this.ws !== null && this.ws.readyState === OPEN;
  }

  /**
   * 현재 룸 코드
   */
  get currentRoomCode(): string | null {
    return this.roomCode;
  }

  /**
   * 클라이언트 ID
   */
  get id(): string {
    return this.clientId;
  }
}
