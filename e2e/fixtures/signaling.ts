import { expect, type BrowserContext, type WebSocketRoute } from '@playwright/test';
import { apiOrigin } from './origins';
import { corsHeaders, routeLocalRequests } from './sequencer';

const roomCode = '1234';
const roomsPath = '/online-sequencer/rooms';
const socketPattern = apiOrigin.replace(/^http/, 'ws') + '/online-sequencer/signaling**';

export function createSignalingFixture() {
  const room = {
    success: true, roomCode, hostId: '', hostToken: 'fixture',
    allowJoin: false, status: 'active', expiresAt: Date.now() + 3_600_000,
    maxParticipants: 4, participantCount: 1,
  };
  const sockets = new Map<string, WebSocketRoute>();
  const unexpected: string[] = [];
  let roomLost = false;

  return {
    roomCode,
    // The server forgets the room, refuses a replacement and drops the host's socket.
    async loseRoomAndRateLimit() {
      roomLost = true;
      await sockets.get(room.hostId)!.close();
    },
    assertExpectedMessages() { expect(unexpected).toEqual([]); },
    async install(context: BrowserContext) {
      await routeLocalRequests(context);
      await context.addInitScript(() => {
        const NativePeerConnection = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends NativePeerConnection {
          constructor(configuration?: RTCConfiguration) {
            super({ ...configuration, iceServers: [] });
          }
        };
      });
      await context.route(`${apiOrigin}${roomsPath}**`, async (route) => {
        const request = route.request();
        const method = request.method();
        const pathname = new URL(request.url()).pathname;
        if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: corsHeaders });
        if (roomLost && method === 'POST' && pathname === roomsPath) {
          return request.headers().authorization
            ? route.fulfill({ status: 404, headers: corsHeaders, json: { success: false, error: 'ROOM_NOT_FOUND' } })
            : route.fulfill({ status: 429, headers: corsHeaders, json: { success: false, error: 'RATE_LIMITED' } });
        }
        if (method === 'POST' && pathname === roomsPath) {
          room.hostId = request.postDataJSON().hostId;
        } else if (method === 'POST' && pathname === `${roomsPath}/${roomCode}/allow-join`) {
          room.allowJoin = true;
        } else if (method === 'POST' && pathname === `${roomsPath}/${roomCode}/kick`) {
          return route.fulfill({ headers: corsHeaders, json: { success: true } });
        } else if (method !== 'GET' || pathname !== `${roomsPath}/${roomCode}`) {
          unexpected.push(`${method} ${pathname}`);
          return route.abort();
        }
        return route.fulfill({ headers: corsHeaders, json: room });
      });
      await context.routeWebSocket(socketPattern, (socket) => {
        const id = new URL(socket.url()).searchParams.get('clientId');
        if (!id) throw new Error('Signaling request has no client ID');
        sockets.set(id, socket);
        const send = (target: WebSocketRoute, action: string, data: object) => {
          target.send(JSON.stringify({ action, data, roomCode }));
        };
        socket.onMessage((raw) => {
          const message = JSON.parse(String(raw));
          switch (message.action) {
            case 'register':
              send(socket, 'registered', {});
              break;
            case 'join': {
              const host = sockets.get(room.hostId);
              if (!room.allowJoin || !host || id === room.hostId) {
                unexpected.push('Join without an available host and unique guest');
                break;
              }
              room.participantCount = 2;
              send(socket, 'joined', { hostId: room.hostId });
              send(host, 'participant-joined', { participantId: id, participantCount: 2 });
              break;
            }
            case 'signaling': {
              const { data } = message;
              const target = sockets.get(data.to);
              if (!target || !['offer', 'answer', 'ice-candidate'].includes(data.type)) {
                unexpected.push(`Invalid signaling message ${data.type} to ${data.to}`);
                break;
              }
              send(target, 'signaling', { ...data, from: id });
              break;
            }
            case 'leave':
              sockets.delete(id);
              if (id === room.hostId && !roomLost) sockets.forEach(target => send(target, 'room-closed', {}));
              // The server tells the host when a participant leaves.
              else if (sockets.has(room.hostId)) send(sockets.get(room.hostId)!, 'participant-left', { participantId: id, participantCount: 1 });
              break;
            default:
              unexpected.push(`Unknown WebSocket action ${message.action}`);
          }
        });
      });
    },
  };
}
