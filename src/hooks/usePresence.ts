import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { getPresenceSnapshot, setLocalLocation, subscribePresence } from '../core/sync/presence';
import { getDisplayName, subscribeDisplayName } from '../utils/displayName';

export function usePresence() {
  return useSyncExternalStore(subscribePresence, getPresenceSnapshot, getPresenceSnapshot);
}

/** 작업 위치를 표시할 다른 사람들 */
export function useOtherPeers() {
  const { selfId, peers } = usePresence();
  return useMemo(() => peers.filter(peer => peer.id !== selfId && !peer.away), [selfId, peers]);
}

export function useDisplayName() {
  return useSyncExternalStore(subscribeDisplayName, getDisplayName, getDisplayName);
}

/** 고른 트랙과 편집 중인 파트를 방에 알립니다. 마스터 채널은 트랙이 아닙니다. */
export function usePublishLocation(selectedTrackId: string | null, editingPartId: string | null): void {
  useEffect(() => {
    setLocalLocation(selectedTrackId === 'master' ? null : selectedTrackId, editingPartId);
  }, [selectedTrackId, editingPartId]);
}
