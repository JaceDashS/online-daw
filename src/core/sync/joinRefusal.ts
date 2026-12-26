/**
 * 참가가 거절됐을 때 게스트에게 보여줄 이유와 다음 할 일입니다.
 * 서버가 보내는 방 정보와 `roomApiErrors.ts`의 에러 코드만 씁니다.
 */
import type { RoomInfo } from './SignalingClient';
import { RoomApiError } from './roomApiErrors';

export const JOIN_NOT_ALLOWED = 'The host is not letting people in yet. Ask the host to press Allow, then press Join again.';
export const JOIN_ROOM_FULL = 'This room is full. Ask the host to free a place, then press Join again.';
export const JOIN_ROOM_EXPIRED = 'This room has expired. Ask the host to start a new room and send you the new code.';

const BY_CODE: Record<string, string> = {
  ROOM_NOT_FOUND: 'No room has this code. Check the four digits with the host; the room may also have expired.',
  INVALID_ROOM_CODE: 'This code is not valid. Check the four digits with the host.',
  KICKED: 'The host removed you from this room. Ask the host for a new room if that was a mistake.',
  RATE_LIMITED: 'Too many tries. Wait a moment, then press Join again.',
};

/** 방 정보에서 알 수 있는 거절 이유. 참가를 시도할 수 있으면 null */
export function getRoomRefusal(info: Partial<RoomInfo>): string | null {
  if (info.status === 'expired') return JOIN_ROOM_EXPIRED;
  if (info.allowJoin) return null;
  return isFull(info) ? JOIN_ROOM_FULL : JOIN_NOT_ALLOWED;
}

function isFull({ participantCount, maxParticipants }: Partial<RoomInfo>): boolean {
  return Number(maxParticipants) > 0 && Number(participantCount) >= Number(maxParticipants);
}

/** 서버가 WebSocket `join`을 거절한 경우. 서버 문구는 그대로 두고 방 정보를 함께 전합니다. */
export class JoinRejectedError extends Error {
  readonly room: Partial<RoomInfo>;

  constructor(message: string, room: Partial<RoomInfo>) {
    super(message);
    this.name = 'JoinRejectedError';
    this.room = room;
  }
}

export function describeJoinError(error: unknown): string {
  if (error instanceof RoomApiError) return (error.code && BY_CODE[error.code]) || error.message;
  if (error instanceof JoinRejectedError) {
    if (isFull(error.room)) return JOIN_ROOM_FULL;
    return `${error.message.replace(/\.$/, '')}. Ask the host to press Allow, then press Join again.`;
  }
  return error instanceof Error ? error.message : 'Failed to join room';
}
