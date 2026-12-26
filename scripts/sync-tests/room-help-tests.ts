/**
 * 방 도움 기능 검증: 이름, 작업 위치 명단, 참가 거절 문구, 초대 링크.
 * WebRTC 대신 메시지를 모아 두는 모의 연결을 사용한다.
 */
import assert from 'node:assert/strict';
import { test, mock } from 'node:test';

import {
  PresenceSession, getPresenceSnapshot, peerLabel, setLocalLocation, PRESENCE_INTERVAL_MS,
  type PresenceLink, type PresencePeer,
} from '../../src/core/sync/presence';
import { notifyRoomChange } from '../../src/core/sync/collaborationSession';
import type { P2PMessage, ConnectionState } from '../../src/core/sync/types/p2p';
import type { ServerToClientMessage } from '../../src/core/sync/SignalingClient';
import { getRoomRefusal, describeJoinError, JoinRejectedError, JOIN_NOT_ALLOWED, JOIN_ROOM_EXPIRED, JOIN_ROOM_FULL } from '../../src/core/sync/joinRefusal';
import { RoomApiError, createRoomApiError } from '../../src/core/sync/roomApiErrors';
import { buildInviteLink, captureInviteCode, clearInviteCode, getInviteCode } from '../../src/core/sync/inviteLink';
import { getDisplayName, normalizeDisplayName, setDisplayName } from '../../src/utils/displayName';

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
const wait = () => mock.timers.tick(PRESENCE_INTERVAL_MS);

function fakeLink(isHost: boolean, clientId: string) {
  const sent: P2PMessage[] = [];
  let receive: (message: P2PMessage) => void = () => {};
  let connection: (peerId: string, state: ConnectionState) => void = () => {};
  const server = new Map<string, (message: ServerToClientMessage) => void>();
  const room = { code: '1234' as string | null };
  const link: PresenceLink = {
    getClientId: () => clientId,
    getIsHost: () => isHost,
    getHostId: () => 'host',
    getRoomCode: () => room.code,
    sendToHost: message => sent.push(message),
    broadcastToAll: message => sent.push(message),
    onP2PMessage: callback => { receive = callback; return () => {}; },
    onConnectionStateChange: callback => { connection = callback; },
    onServerMessage: (action, callback) => { server.set(action, callback); },
  };
  const session = new PresenceSession(link);
  let id = 0;
  return {
    session,
    sent,
    receive: (type: P2PMessage['type'], from: string, data?: unknown) =>
      receive({ id: `${from}-${id++}`, type, from, timestamp: Date.now(), data }),
    connection: (peerId: string, state: ConnectionState) => connection(peerId, state),
    server: (action: 'participant-joined' | 'participant-left', participantId: string) =>
      server.get(action)!({ action, data: { participantId } }),
    end: () => { room.code = null; notifyRoomChange(); },
    roster: () => (sent.at(-1)?.data as { peers: PresencePeer[] }).peers,
  };
}

test('display names are trimmed, limited to 24 characters and free of control characters', () => {
  assert.equal(normalizeDisplayName('  Mina  '), 'Mina');
  assert.equal(normalizeDisplayName('a\u0000b\nc\u202ed'), 'abcd');
  assert.equal(Array.from(normalizeDisplayName('🎹'.repeat(30))).length, 24);
  assert.equal(normalizeDisplayName(undefined), '');
  assert.equal(normalizeDisplayName('<b>x</b>'), '<b>x</b>');
  setDisplayName('   ');
  assert.equal(getDisplayName(), '');
});

test('the host numbers guests, passes names and places on and removes leavers', () => {
  const host = fakeLink(true, 'host');
  host.server('participant-joined', 'a');
  host.receive('state-request', 'a');
  host.server('participant-joined', 'b');
  wait();
  assert.deepEqual(host.roster().map(peer => [peer.id, peerLabel(peer)]), [['host', 'Host'], ['a', 'Guest 1'], ['b', 'Guest 2']]);

  wait();
  host.receive('presence', 'a', { name: `  ${'n'.repeat(40)} `, trackId: 'track-1', partId: 'part-1' });
  wait();
  assert.equal(host.roster()[1].name, 'n'.repeat(24));
  assert.equal(host.roster()[1].partId, 'part-1');
  assert.equal(getPresenceSnapshot().peers[1].trackId, 'track-1');

  host.receive('presence', 'stranger', { name: 'x', trackId: 'track-1' });
  host.server('participant-left', 'a');
  wait();
  assert.deepEqual(host.roster().map(peer => peer.id), ['host', 'b']);

  host.server('participant-joined', 'c');
  wait();
  assert.equal(host.roster().find(peer => peer.id === 'c')!.number, 1);
  host.end();
  assert.deepEqual(getPresenceSnapshot().peers, []);
});

test('a peer retry drops the old place and keeps the number', () => {
  const host = fakeLink(true, 'host');
  host.receive('state-request', 'a');
  host.receive('presence', 'a', { name: '', trackId: 'track-1', partId: 'part-1' });
  wait();
  host.connection('a', 'disconnected');
  wait();
  assert.equal(host.roster()[1].away, true);
  host.connection('a', 'failed');
  wait();
  assert.equal(host.roster().length, 1);
  host.receive('state-request', 'a');
  wait();
  assert.deepEqual(host.roster()[1], { id: 'a', name: '', number: 1, trackId: null, partId: null, away: false });

  host.session.remove('a');
  wait();
  assert.equal(host.roster().length, 1);
  host.end();
});

test('presence is sent at most once per interval and only on change', () => {
  const host = fakeLink(true, 'host');
  host.receive('state-request', 'a');
  wait();
  const before = host.sent.length;
  for (let i = 0; i < 20; i++) setLocalLocation(`track-${i}`, null);
  assert.equal(host.sent.length, before + 1);
  wait();
  assert.equal(host.sent.length, before + 2);
  assert.equal(host.roster()[0].trackId, 'track-19');
  setLocalLocation('track-18', null);
  setLocalLocation('track-19', null);
  wait();
  wait();
  assert.equal(host.sent.length, before + 2);
  setDisplayName('Host name');
  wait();
  assert.equal(host.roster()[0].name, 'Host name');
  setDisplayName('');
  setLocalLocation(null, null);
  host.end();
});

test('a guest reports after each snapshot, trusts only the host roster and hides places while the host is away', () => {
  const guest = fakeLink(false, 'a');
  setLocalLocation('track-1', null);
  assert.equal(guest.sent.length, 0);
  guest.receive('initial-state', 'host');
  assert.equal(guest.sent.at(-1)!.type, 'presence');
  assert.deepEqual(guest.sent.at(-1)!.data, { name: '', trackId: 'track-1', partId: null });

  const peers = [
    { id: 'host', name: '', number: 0, trackId: 'track-2', partId: null, away: false },
    { id: 'a', name: '', number: 1, trackId: null, partId: null, away: false },
    { id: 'bad', name: 'x', number: 9 },
  ];
  guest.receive('presence-roster', 'intruder', { peers });
  assert.deepEqual(getPresenceSnapshot().peers, []);
  guest.receive('presence-roster', 'host', { peers });
  assert.deepEqual(getPresenceSnapshot().peers.map(peer => peer.id), ['host', 'a']);
  guest.connection('host', 'connecting');
  assert.equal(getPresenceSnapshot().peers[0].away, true);
  guest.connection('host', 'connected');
  assert.equal(getPresenceSnapshot().peers[0].away, false);

  // 재접속하면 내용이 같아도 다시 알립니다.
  wait();
  const count = guest.sent.length;
  guest.receive('initial-state', 'host');
  assert.equal(guest.sent.length, count + 1);
  setLocalLocation(null, null);
  guest.end();
});

test('join refusals name the reason and the next step', () => {
  const info = { status: 'active' as const, allowJoin: false, participantCount: 1, maxParticipants: 4 };
  assert.equal(getRoomRefusal(info), JOIN_NOT_ALLOWED);
  assert.equal(getRoomRefusal({ ...info, participantCount: 4 }), JOIN_ROOM_FULL);
  assert.equal(getRoomRefusal({ ...info, status: 'expired' }), JOIN_ROOM_EXPIRED);
  assert.equal(getRoomRefusal({ ...info, allowJoin: true, participantCount: 4 }), null);
  assert.match(describeJoinError(createRoomApiError(404, { error: 'ROOM_NOT_FOUND' }, 'x')), /Check the four digits/);
  assert.match(describeJoinError(createRoomApiError(403, { error: 'KICKED' }, 'x')), /removed you/);
  assert.equal(describeJoinError(new RoomApiError(500, 'INTERNAL_ERROR', 'Failed to get room (HTTP 500)')), 'Failed to get room (HTTP 500)');
  assert.equal(describeJoinError(new JoinRejectedError('Not allowed.', info)), 'Not allowed. Ask the host to press Allow, then press Join again.');
  assert.equal(describeJoinError(new JoinRejectedError('no', { participantCount: 4, maxParticipants: 4 })), JOIN_ROOM_FULL);
  assert.equal(describeJoinError(new Error('First offer failed')), 'First offer failed');
});

test('invitation links use the page address on the web and the public address on the desktop', () => {
  const web = { protocol: 'https:', origin: 'https://app.example', pathname: '/' };
  const file = { protocol: 'file:', origin: 'null', pathname: '/C:/app/index.html' };
  const published = () => 'https://public.example/';
  assert.equal(buildInviteLink('0042', web, false, published), 'https://app.example/?room=0042');
  assert.equal(buildInviteLink('0042', file, true, published), 'https://public.example/?room=0042');
  assert.equal(buildInviteLink('0042', { ...web, origin: 'http://localhost:5173' }, true, published), 'https://public.example/?room=0042');
  assert.equal(buildInviteLink('0042', file, true, () => null), null);
});

test('the room code is read once and removed from the address', () => {
  const replaced: string[] = [];
  const open = (href: string) => {
    Object.assign(globalThis, { window: { location: { href }, history: { state: null, replaceState: (_s: unknown, _t: string, url: URL) => replaced.push(url.href) } } });
    captureInviteCode();
  };
  open('https://app.example/?room=0042&x=1#top');
  assert.equal(getInviteCode(), '0042');
  assert.equal(replaced.at(-1), 'https://app.example/?x=1#top');
  clearInviteCode();
  open('https://app.example/?room=42abc');
  assert.equal(getInviteCode(), null);
  assert.equal(replaced.at(-1), 'https://app.example/');
  Reflect.deleteProperty(globalThis, 'window');
});
