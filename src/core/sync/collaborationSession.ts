import type { CollaborationManager } from './CollaborationManager';

type ManagerListener = (manager: CollaborationManager | null) => void;

let currentManager: CollaborationManager | null = null;
const listeners = new Set<ManagerListener>();
const roomListeners = new Set<() => void>();

export function setCollaborationManager(manager: CollaborationManager | null): void {
  currentManager = manager;
  listeners.forEach((listener) => listener(currentManager));
  notifyRoomChange();
}

export function notifyRoomChange(): void {
  roomListeners.forEach((listener) => listener());
}

/** 방 참가 여부가 바뀔 수 있을 때 알립니다. */
export function subscribeRoom(listener: () => void): () => void {
  roomListeners.add(listener);
  return () => {
    roomListeners.delete(listener);
  };
}

export function getCollaborationManager(): CollaborationManager | null {
  return currentManager;
}

/** Whether project replacement must be prevented, including rooms with no connected peers. */
export function isCollaborationSessionActive(): boolean {
  return getCollaborationManager()?.getRoomCode() != null;
}

export function subscribeCollaborationManager(listener: ManagerListener): () => void {
  listeners.add(listener);
  listener(currentManager);
  return () => {
    listeners.delete(listener);
  };
}
