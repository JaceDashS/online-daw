/**
 * 연결 수명 주기 검증: 재연결, 서버 오류, 방 삭제 경합, 방 복원, 초기 상태 적용 실패.
 * WebRTC와 시그널링 서버는 모의 객체를 사용한다.
 */
import assert from 'node:assert/strict';
import { test, mock } from 'node:test';

import { CollaborationManager } from '../../src/core/sync/CollaborationManager';
import { SignalingClient } from '../../src/core/sync/SignalingClient';
import { SyncManager } from '../../src/core/sync/SyncManager';
import { WebRTCManager } from '../../src/core/sync/WebRTCManager';
import { setTransport, resetTransport, type IHttpResponse } from '../../src/transport';
import { loadHostRoom } from '../../src/core/sync/hostTokenStore';
import { RoomApiError } from '../../src/core/sync/roomApiErrors';
import type { P2PMessage } from '../../src/core/sync/types/p2p';

class FakeChannel {
  readyState = 'connecting';
  bufferedAmount = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  send() {}
  close() { this.readyState = 'closed'; }
}

class FakePeer {
  static all: FakePeer[] = [];
  static failOffer = false;
  connectionState = 'new';
  signalingState = 'stable';
  iceGatheringState = 'complete';
  localDescription: { type: string; sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  closed = false;
  onconnectionstatechange: (() => void) | null = null;
  onicecandidate: unknown = null;
  ondatachannel: ((event: { channel: FakeChannel }) => void) | null = null;
  constructor() { FakePeer.all.push(this); }
  createDataChannel() { return new FakeChannel(); }
  async createOffer() { return { type: 'offer', sdp: 'offer' }; }
  async createAnswer() { return { type: 'answer', sdp: 'answer' }; }
  async setLocalDescription(value: { type: string; sdp: string }) {
    this.localDescription = value;
    this.signalingState = value.type === 'offer' ? 'have-local-offer' : 'stable';
  }
  async setRemoteDescription(value: { type: string; sdp: string }) {
    if (FakePeer.failOffer) throw new Error('Invalid SDP');
    if (value.type === 'answer' && this.signalingState !== 'have-local-offer') throw new Error('InvalidStateError');
    this.remoteDescription = value;
    this.signalingState = value.type === 'offer' ? 'have-remote-offer' : 'stable';
  }
  async addIceCandidate() {}
  close() { this.closed = true; }
  emit(state: string) { this.connectionState = state; this.onconnectionstatechange?.(); }
}

Object.assign(globalThis, {
  RTCPeerConnection: FakePeer,
  RTCSessionDescription: class { constructor(init: object) { Object.assign(this, init); } },
  window: { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) },
});
process.env.VITE_API_URL = 'https://example.test';

const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const offer = { type: 'offer' as const, sdp: 'offer' };

function quiet() {
  mock.method(console, 'error', () => {});
  mock.method(console, 'warn', () => {});
}

test.afterEach(() => { mock.restoreAll(); mock.timers.reset(); FakePeer.all = []; FakePeer.failOffer = false; resetTransport(); });

test('a replaced guest connection cannot remove the reconnected one', async () => {
  const host = new WebRTCManager('host', true, { iceServers: [] });
  await host.addGuest('guest', offer);
  const [first] = FakePeer.all;
  const states: string[] = [];
  host.onConnectionStateChange('guest', state => states.push(state));
  await host.addGuest('guest', offer);
  const second = FakePeer.all[1];
  assert.equal(first.closed, true, 'old connection is closed');
  first.emit('failed');
  assert.equal(second.closed, false);
  assert.equal(host.getPeerConnectionState('guest'), 'connecting');
  assert.deepEqual(states, [], 'old listeners do not pile up');
});

test('a failed guest offer leaves no peer behind', async () => {
  quiet();
  const host = new WebRTCManager('host', true, { iceServers: [] });
  FakePeer.failOffer = true;
  await assert.rejects(host.addGuest('guest', offer), /Invalid SDP/);
  assert.equal(host.getPeerConnectionState('guest'), null);
  assert.equal(FakePeer.all[0].closed, true);
});

test('an answer for an abandoned offer is not applied to the next connection', async () => {
  const host = new WebRTCManager('host', true, { iceServers: [] });
  const guest = new WebRTCManager('guest', false, { iceServers: [] });
  const firstOffer = await guest.connectToHost('host');
  const stale = await host.addGuest('guest', firstOffer);
  guest.disconnect(true);
  const nextOffer = await guest.connectToHost('host');
  const peer = FakePeer.all.at(-1)!;
  await guest.setHostAnswer(stale);
  assert.equal(peer.remoteDescription, null);
  const current = await host.addGuest('guest', nextOffer);
  await guest.setHostAnswer(current);
  assert.ok(peer.remoteDescription);
  // A duplicate answer is ignored instead of rejecting.
  await guest.setHostAnswer(current);
});

test('an answer from an older peer without an attempt tag is still accepted', async () => {
  const guest = new WebRTCManager('guest', false, { iceServers: [] });
  await guest.connectToHost('host');
  await guest.setHostAnswer({ type: 'answer', sdp: 'answer' });
  assert.ok(FakePeer.all[0].remoteDescription);
});

function guestManager() {
  const manager = new CollaborationManager();
  const sent: Array<{ type: string }> = [];
  const signaling = { open: true };
  const client = (manager as unknown as { signalingClient: SignalingClient }).signalingClient;
  client.sendSignalingMessage = message => {
    if (!signaling.open) throw new Error('WebSocket is not connected');
    sent.push(message);
  };
  client.disconnect = () => {};
  Object.assign(manager, { roomCode: '1234', hostId: 'host' });
  const connect = () => (manager as unknown as { connectToHost(id: string): Promise<void> }).connectToHost('host');
  return { manager, sent, signaling, connect, offers: () => sent.filter(m => m.type === 'offer').length };
}

async function advance(ms: number) {
  for (let elapsed = 0; elapsed < ms; elapsed += 500) { mock.timers.tick(500); await flush(); }
}

test('P2P reconnect keeps its three attempts while signaling is down', async () => {
  quiet();
  mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, signaling, connect, offers } = guestManager();
  await connect();
  signaling.open = false;
  FakePeer.all[0].emit('failed');
  await advance(1500); // 1回目の試行は送信に失敗する。
  signaling.open = true;
  await advance(3000);
  assert.equal(offers(), 2, 'a later attempt sends a new offer');
  manager.disconnect();
});

test('an unanswered offer is retried at most three times', async () => {
  quiet();
  mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, connect, offers } = guestManager();
  await connect();
  await advance(120_000);
  assert.equal(offers(), 4);
  manager.disconnect();
});

test('disconnect during a reconnect attempt schedules nothing more', async () => {
  quiet();
  mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, connect, offers } = guestManager();
  await connect();
  manager.disconnect();
  await advance(120_000);
  assert.equal(offers(), 1);
});

test('a rejected signaling handler does not leak an unhandled rejection', async () => {
  quiet();
  const manager = new CollaborationManager();
  const rejections: unknown[] = [];
  const record = (error: unknown) => rejections.push(error);
  process.on('unhandledRejection', record);
  try {
    FakePeer.failOffer = true;
    Object.assign(manager, { roomCode: '1234', isHost: true });
    (manager as unknown as { webRTCManager: WebRTCManager }).webRTCManager = new WebRTCManager('host', true, { iceServers: [] });
    const client = (manager as unknown as { signalingClient: { signalingCallbacks: Array<(m: object) => void> } }).signalingClient;
    client.signalingCallbacks[0]({ type: 'offer', from: 'guest', to: manager.getClientId(), data: { sdp: offer } });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(rejections, []);
  } finally { process.off('unhandledRejection', record); }
});

const ok = (body: object): IHttpResponse => ({ ok: true, status: 200, json: async () => body, text: async () => '' });

function signalingClient(reply: (request: { action: string }) => object | null) {
  const client = new SignalingClient();
  Object.assign(client, {
    isConnected: true,
    ws: { readyState: 1, close() {}, send(data: string) {
      const response = reply(JSON.parse(data));
      if (response) queueMicrotask(() => (client as unknown as { handleMessage(m: object): void }).handleMessage(response));
    } },
  });
  return client;
}

const listeners = (client: SignalingClient) => [...(client as unknown as { messageCallbacks: Map<string, unknown[]> })
  .messageCallbacks.values()].reduce((count, list) => count + list.length, 0);

test('register and join surface server errors instead of timing out', async () => {
  quiet();
  mock.timers.enable({ apis: ['setTimeout'] });
  setTransport({ connectWebSocket: async () => { throw new Error('unused'); },
    request: async options => ok(options.method === 'POST' ? { roomCode: '1234', hostToken: 't' }
      : { success: true, allowJoin: true }) });
  for (const action of ['register', 'join'] as const) {
    const client = signalingClient(() => ({ action: 'error', error: 'Room not found' }));
    const result = action === 'register' ? client.registerRoom('host') : client.joinRoom('1234');
    const checked = assert.rejects(result, /Room not found/);
    await flush();
    mock.timers.tick(5000);
    await checked;
    assert.equal(listeners(client), 0);
  }
  const silent = signalingClient(() => null);
  const timedOut = assert.rejects(silent.joinRoom('1234'), /Join timeout/);
  await flush();
  mock.timers.tick(5000);
  await timedOut;
  assert.equal(listeners(silent), 0, 'join removes its listener on timeout');
});

test('a late room deletion does not clear the next hosting session', async () => {
  const storage = new Map<string, string>();
  Object.assign(globalThis, { sessionStorage: { getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) } });
  let finishDelete!: (response: IHttpResponse) => void;
  let token = 'old';
  setTransport({ connectWebSocket: async () => { throw new Error('unused'); },
    request: options => options.method === 'DELETE'
      ? new Promise(resolve => { finishDelete = resolve; })
      : Promise.resolve(ok({ roomCode: token === 'old' ? '1111' : '2222', hostToken: token })) });
  const register = (request: { action: string }) => request.action === 'register'
    ? { action: 'registered', roomCode: token === 'old' ? '1111' : '2222' } : null;
  const client = signalingClient(register);
  try {
    await client.registerRoom('host');
    const deleting = client.deleteRoom('1111');
    client.disconnect();
    token = 'new';
    const next = signalingClient(register);
    Object.assign(client, { isConnected: true, ws: (next as unknown as { ws: unknown }).ws });
    (client as unknown as { ws: { send(data: string): void } }).ws.send = data => {
      if (JSON.parse(data).action === 'register') queueMicrotask(() =>
        (client as unknown as { handleMessage(m: object): void }).handleMessage({ action: 'registered', roomCode: '2222' }));
    };
    await client.registerRoom('host');
    finishDelete(ok({}));
    await deleting;
    assert.equal(client.currentRoomCode, '2222');
    assert.equal(loadHostRoom('host')?.hostToken, 'new');
    assert.equal((client as unknown as { hostToken: string }).hostToken, 'new');
  } finally { Reflect.deleteProperty(globalThis, 'sessionStorage'); }
});

function restoring(isHost: boolean, result: () => Promise<unknown>) {
  const manager = new CollaborationManager();
  const calls: string[] = [];
  Object.assign(manager, {
    isHost, roomCode: '1234', hostId: 'host',
    syncManager: { disconnect: () => calls.push('sync') },
    webRTCManager: { disconnect: () => calls.push('peer') },
    signalingClient: { registerRoom: result, joinRoom: result, disconnect: () => calls.push('signaling'), getRoomExpiresAt: () => null },
  });
  const sessions: Array<string | null> = [];
  manager.onSessionChange?.(code => sessions.push(code));
  const restore = () => (manager as unknown as { restoreRoomState(): Promise<void> }).restoreRoomState();
  return { manager, calls, sessions, restore };
}

test('a host whose room cannot be restored ends the whole session and tells the UI', async () => {
  quiet();
  const { manager, calls, sessions, restore } = restoring(true, async () => { throw new Error('Room not found'); });
  await restore();
  assert.deepEqual(calls.sort(), ['peer', 'signaling', 'sync']);
  assert.equal(manager.getRoomCode(), null);
  assert.equal(manager.getIsHost(), false);
  assert.deepEqual(sessions, [null]);
});

function refusedRestore(guests: string[], error: () => Error) {
  const context = restoring(true, async () => { throw error(); });
  const sent: P2PMessage[] = [];
  Object.assign(context.manager, {
    webRTCManager: { disconnect: () => context.calls.push('peer'), getConnectedGuests: () => guests,
      broadcastToAll: (message: P2PMessage) => sent.push(message) },
  });
  Object.assign((context.manager as unknown as { signalingClient: object }).signalingClient, { connected: true });
  const reasons: Array<string | undefined> = [];
  context.manager.onSessionChange((_code, reason) => reasons.push(reason));
  const lost: number[] = [];
  context.manager.onRoomAvailabilityChange(available => lost.push(available ? 1 : 0));
  return { ...context, sent, reasons, lost };
}

const refusals = [
  () => new RoomApiError(429, 'RATE_LIMITED', 'Too many room requests. Please wait a while and try again.'),
  () => new RoomApiError(409, 'ACTIVE_ROOM_LIMIT', 'You already have an active room.'),
  () => new RoomApiError(409, 'NO_AVAILABLE_ROOM_CODES', 'No room codes are available right now.'),
];

test('a refused restore keeps the session of connected guests and warns once', async () => {
  quiet();
  for (const refusal of refusals) {
    const { manager, calls, sessions, lost, restore } = refusedRestore(['guest'], refusal);
    await restore();
    await restore();
    assert.deepEqual(calls, []);
    assert.equal(manager.getRoomCode(), '1234', 'the session stays active');
    assert.equal(manager.isRoomUnavailable(), true);
    assert.deepEqual(sessions, []);
    assert.deepEqual(lost, [0]);
    await assert.rejects(manager.allowJoin(60), /no longer works/);
    // Kicking closes the peer link without asking the server about the missing room.
    Object.assign((manager as unknown as { webRTCManager: object }).webRTCManager,
      { removeGuest: (id: string) => calls.push(`remove ${id}`) });
    await manager.kickParticipant('guest');
    assert.deepEqual(calls, ['remove guest']);
  }
});

test('a refused restore without guests ends the session with the server reason', async () => {
  quiet();
  for (const refusal of refusals) {
    const { manager, calls, sessions, reasons, lost, restore } = refusedRestore([], refusal);
    await restore();
    assert.deepEqual(calls.sort(), ['peer', 'signaling', 'sync']);
    assert.equal(manager.getRoomCode(), null);
    assert.equal(manager.getIsHost(), false);
    assert.deepEqual(sessions, [null]);
    assert.deepEqual(reasons, [`The room no longer exists. ${refusal().message}`]);
    assert.deepEqual(lost, []);
  }
});

test('network errors, server errors and timeouts keep the session as before', async () => {
  quiet();
  for (const error of [new TypeError('Failed to fetch'), new RoomApiError(503, null, 'Failed to create room (HTTP 503)'),
    new Error('Server did not respond. Please check your connection and try again.')]) {
    for (const guests of [[], ['guest']]) {
      const { manager, calls, sessions, lost, restore } = refusedRestore(guests, () => error);
      await assert.rejects(restore(), (thrown) => thrown === error);
      assert.deepEqual(calls, []);
      assert.equal(manager.getRoomCode(), '1234');
      assert.equal(manager.isRoomUnavailable(), false);
      assert.deepEqual([...sessions, ...lost], []);
    }
  }
});

test('a later successful restore brings back or replaces the room code', async () => {
  quiet();
  for (const code of ['1234', '5678']) {
    let refused = true;
    const { manager, sessions, lost, restore } = refusedRestore(['guest'], refusals[0]);
    Object.assign((manager as unknown as { signalingClient: object }).signalingClient, {
      registerRoom: async () => { if (refused) throw refusals[0](); return code; },
    });
    await restore();
    refused = false;
    await restore();
    assert.equal(manager.isRoomUnavailable(), false);
    assert.equal(manager.getRoomCode(), code);
    assert.deepEqual(sessions, code === '1234' ? [] : [code]);
    assert.deepEqual(lost, [0, 1]);
  }
});

test('stopping a host with an unusable room tells guests over P2P and skips the server deletion', async () => {
  quiet();
  const { manager, sent, restore } = refusedRestore(['guest'], refusals[0]);
  let deletes = 0;
  Object.assign((manager as unknown as { signalingClient: object }).signalingClient,
    { connected: false, deleteRoom: async () => { deletes++; } });
  await restore();
  manager.disconnect();
  assert.deepEqual(sent.map(message => message.type), ['session-end']);
  assert.equal(deletes, 0);
  assert.equal(manager.isRoomUnavailable(), false);
});

test('a guest ends the session when the host says it is over', () => {
  const { manager, calls, sessions } = restoring(false, async () => {});
  const dispatch = (from: string) => (manager as unknown as { dispatchP2PMessage(m: P2PMessage): void })
    .dispatchP2PMessage({ id: `end-${from}`, type: 'session-end', from, timestamp: 1 });
  dispatch('other');
  assert.deepEqual(calls, []);
  dispatch('host');
  assert.equal(manager.getRoomCode(), null);
  assert.deepEqual(sessions, [null]);
});

test('a host restored into a new room reports the new code', async () => {
  quiet();
  const { sessions, restore } = restoring(true, async () => '5678');
  await restore();
  assert.deepEqual(sessions, ['5678']);
});

test('a guest that cannot rejoin signaling keeps its P2P session', async () => {
  for (const message of ['Room is not accepting new participants', 'Room not found']) {
    mock.restoreAll();
    const errors = mock.method(console, 'error', () => {});
    mock.method(console, 'warn', () => {});
    const { manager, calls, restore } = restoring(false, async () => { throw new Error(message); });
    await restore();
    assert.equal(manager.getRoomCode(), '1234');
    assert.deepEqual(calls, []);
    assert.equal(errors.mock.callCount(), 0);
  }
});

test('a guest stays blocked after a broken snapshot and gives up after three retries', () => {
  quiet();
  const sent: P2PMessage[] = [];
  let receive!: (message: P2PMessage) => void;
  const manager = new SyncManager({
    getClientId: () => 'guest', getIsHost: () => false,
    onP2PMessage: (callback: (message: P2PMessage) => void) => { receive = callback; return () => {}; },
    sendToHost: (message: P2PMessage) => sent.push(message),
  } as unknown as CollaborationManager);
  const blocked = () => (manager as unknown as { awaitingBaseline: boolean }).awaitingBaseline;
  manager.requestInitialState();
  for (let i = 0; i < 6; i++) {
    receive({ id: 'broken-' + i, type: 'initial-state', from: 'host', timestamp: i, protocolVersion: 3,
      data: { projectState: { tracks: 1 }, isInitial: true } });
  }
  assert.equal(blocked(), true);
  assert.equal(sent.filter(m => m.type === 'state-request').length, 4);
  manager.disconnect();
});

function reconnecting() {
  const context = guestManager();
  const states: string[] = [];
  const counts = { disconnect: 0, baseline: 0 };
  const { manager } = context;
  Object.assign(manager, { syncManager: { disconnect: () => {}, requestInitialState: () => { counts.baseline++; } } });
  const disconnect = manager.disconnect.bind(manager);
  manager.disconnect = () => { counts.disconnect++; disconnect(); };
  manager.onConnectionStateChange((_peer, state) => states.push(state));
  return { ...context, states, counts };
}

test('a short disconnect that recovers by itself keeps the connection', async () => {
  quiet();
  mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, connect, offers, states, counts } = reconnecting();
  await connect();
  const [peer] = FakePeer.all;
  peer.emit('connected');
  peer.emit('disconnected');
  await advance(3000);
  peer.emit('connected');
  await advance(60_000);
  assert.equal(offers(), 1);
  assert.deepEqual(states, ['connected', 'connecting', 'connected']);
  assert.equal(counts.disconnect, 0);
  manager.disconnect();
});

test('a successful retry keeps the session and asks for a new baseline', async () => {
  quiet();
  mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, connect, offers, states, counts } = reconnecting();
  await connect();
  FakePeer.all[0].emit('failed');
  await advance(1500);
  assert.equal(offers(), 2);
  const channel = (manager as unknown as { webRTCManager: { hostConnection: { dataChannel: FakeChannel } } })
    .webRTCManager.hostConnection.dataChannel;
  FakePeer.all[1].emit('connected');
  channel.readyState = 'open';
  channel.onopen!();
  await advance(60_000);
  assert.equal(counts.baseline, 1);
  assert.deepEqual(states, ['connecting', 'connected']);
  assert.equal(manager.getRoomCode(), '1234');
  manager.disconnect();
});

test('used up retries end the session once', async () => {
  quiet();
  mock.timers.enable({ apis: ['setTimeout'] });
  const { manager, connect, offers, states, counts } = reconnecting();
  await connect();
  await advance(120_000);
  assert.equal(offers(), 4);
  assert.equal(counts.disconnect, 1);
  assert.equal(states.filter(state => state === 'closed').length, 1);
  assert.ok(!states.includes('failed') && !states.includes('disconnected'));
  assert.equal(manager.getRoomCode(), null);
});

test('leaving during a retry cancels every timer', async () => {
  quiet();
  mock.timers.enable({ apis: ['setTimeout'] });
  for (const state of ['failed', 'disconnected']) {
    const { manager, connect, offers, states } = reconnecting();
    await connect();
    FakePeer.all.at(-1)!.emit(state);
    manager.disconnect();
    await advance(120_000);
    assert.equal(offers(), 1);
    assert.deepEqual(states, ['connecting']);
  }
});

test('a queued large edit survives a peer reconnect', () => {
  quiet();
  const guest = new WebRTCManager('guest', false, { iceServers: [] });
  const internal = guest as unknown as {
    setupDataChannel(channel: unknown, id: string): void;
    hostConnection: unknown;
  };
  const sent: string[] = [];
  const open = () => {
    const channel = { readyState: 'open', bufferedAmount: 0, close() {}, send: (p: string) => sent.push(p),
      onmessage: null as null | ((event: { data: string }) => void) };
    internal.hostConnection = { id: 'host', dataChannel: channel, connection: { sctp: { maxMessageSize: 1000 }, close() {} } };
    internal.setupDataChannel(channel, 'host');
    return channel;
  };
  open().onmessage!({ data: JSON.stringify({ id: 's', type: 'initial-state', from: 'host', timestamp: 1, protocolVersion: 3 }) });
  guest.disconnect(true);
  guest.sendToHost({ id: 'large', type: 'change', from: 'guest', timestamp: 2, data: 'x'.repeat(5000) });
  open();
  guest.sendToHost({ id: 'after', type: 'ping', from: 'guest', timestamp: 3 });
  assert.ok(sent.length > 2, 'the queued edit is sent in frames');
  assert.ok(sent.every(frame => JSON.parse(frame).type !== 'error'));
  guest.disconnect();
});

test('a kicked guest cannot reconnect with a new offer', async () => {
  quiet();
  const manager = new CollaborationManager();
  const sent: unknown[] = [];
  const webRTC = new WebRTCManager('host', true, { iceServers: [] });
  Object.assign(manager, { roomCode: '1234', isHost: true, webRTCManager: webRTC });
  const client = (manager as unknown as { signalingClient: SignalingClient }).signalingClient;
  client.kickParticipant = async () => {};
  client.sendSignalingMessage = message => { sent.push(message); };
  await manager.kickParticipant('guest');
  (client as unknown as { signalingCallbacks: Array<(m: object) => void> }).signalingCallbacks[0](
    { type: 'offer', from: 'guest', to: manager.getClientId(), data: { sdp: offer } });
  await flush();
  assert.equal(webRTC.getPeerConnectionState('guest'), null);
  assert.deepEqual(sent, []);
});
