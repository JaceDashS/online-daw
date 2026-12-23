/**
 * 사본을 쓴 페이지가 아직 열려 있는지 알아냅니다.
 *
 * Web Locks가 있으면 페이지가 살아 있는 동안 자기 ID의 락을 들고 있습니다.
 * 없으면(보안 컨텍스트가 아닌 http 주소 등) BroadcastChannel로 물어 답이 없는 페이지를 닫힌 것으로 봅니다.
 */
const PREFIX = 'online-sequencer-recovery:';
const PING_WAIT_MS = 1000;

export interface PagePresence {
  /** 닫힌 페이지만 골라 잠급니다. 잠근 페이지는 release 전까지 다른 탭에 제안되지 않습니다. */
  claim(pageIds: string[]): Promise<string[]>;
  /** keep에 적은 페이지만 남기고 풉니다. */
  release(keep?: string): void;
}

export function createPagePresence(
  pageId: string,
  locks: LockManager | null | undefined = globalThis.navigator?.locks,
  Channel: typeof BroadcastChannel | undefined = globalThis.BroadcastChannel,
  pingWaitMs = PING_WAIT_MS,
): PagePresence {
  return locks ? createLockPresence(pageId, locks) : createChannelPresence(pageId, Channel, pingWaitMs);
}

function createLockPresence(pageId: string, locks: LockManager): PagePresence {
  void locks.request(PREFIX + pageId, () => new Promise<never>(() => {})).catch(() => {});
  const releases = new Map<string, () => void>();
  const claimOne = (other: string) => new Promise<boolean>((resolve) => {
    locks.request(PREFIX + other, { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(false);
        return undefined;
      }
      return new Promise<void>((release) => {
        releases.set(other, release);
        resolve(true);
      });
    }).catch(() => resolve(false));
  });
  return {
    async claim(pageIds) {
      const free = await Promise.all(pageIds.map(claimOne));
      return pageIds.filter((_id, index) => free[index]);
    },
    release(keep) {
      for (const [other, release] of releases) {
        if (other === keep) continue;
        release();
        releases.delete(other);
      }
    },
  };
}

type PresenceMessage = { type: 'who' } | { type: 'here'; pageIds: string[] };

function createChannelPresence(pageId: string, Channel: typeof BroadcastChannel | undefined, pingWaitMs: number): PagePresence {
  // 물어볼 방법이 없으면 열린 탭의 사본을 제안하지 않도록 아무것도 잠그지 않습니다.
  if (!Channel) return { claim: async () => [], release() {} };
  const channel = new Channel(PREFIX);
  let claimed: string[] = [];
  let answers: Set<string> | null = null;
  channel.onmessage = ({ data }: MessageEvent<PresenceMessage>) => {
    if (data.type === 'who') channel.postMessage({ type: 'here', pageIds: [pageId, ...claimed] });
    else if (answers) data.pageIds.forEach(id => answers!.add(id));
  };
  return {
    async claim(pageIds) {
      if (pageIds.length === 0) return [];
      answers = new Set();
      channel.postMessage({ type: 'who' });
      await new Promise(resolve => setTimeout(resolve, pingWaitMs));
      const free = pageIds.filter(id => !answers!.has(id));
      answers = null;
      claimed = [...claimed, ...free];
      return free;
    },
    release(keep) {
      claimed = claimed.filter(id => id === keep);
    },
  };
}
