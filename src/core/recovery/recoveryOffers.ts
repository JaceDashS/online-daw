/**
 * 닫힌 페이지가 남긴 사본을 최신순으로 제안합니다.
 */
import type { Project } from '../../types/project';
import { fromRecoveryRecords, isRecoveryHeader, RECOVERY_FORMAT_VERSION } from './recoveryRecords';
import type { RecoveryBackend } from './recoveryStore';
import type { PagePresence } from './pagePresence';

export const MAX_ORPHANED_COPIES = 3;

export interface RecoveryOffer {
  copyId: string;
  projectName: string;
  savedAt: number;
  trackCount: number;
  noteCount: number;
}

interface Candidate {
  copyId: string;
  /** 새 것부터 */
  sequences: number[];
  savedAt: number;
}

export interface RecoveryOfferOptions {
  backend: RecoveryBackend;
  presence: PagePresence;
  pageId: string;
  /** 읽을 수 없는 사본을 지웠습니다. 한 번만 부릅니다. */
  onUnreadable(): void;
  /** setProject와 같은 검증과 마이그레이션. 읽을 수 없으면 던집니다. */
  validate(project: Project): void;
}

export const pageIdOfCopy = (copyId: string) => copyId.slice(0, copyId.lastIndexOf('.'));

export function createRecoveryOffers({ backend, presence, pageId, onUnreadable, validate }: RecoveryOfferOptions) {
  let queue: Candidate[] = [];
  let reported = false;

  const discard = (copyId: string) => backend.remove([copyId]).catch(() => {});
  const drop = async (copyId: string) => {
    await discard(copyId);
    if (reported) return;
    reported = true;
    onUnreadable();
  };

  /** 가장 새 사본이 깨졌으면 직전 사본을 씁니다. */
  const load = async (candidate: Candidate): Promise<{ offer: RecoveryOffer; project: Project } | null> => {
    for (const sequence of candidate.sequences) {
      const records = await backend.read({ copyId: candidate.copyId, sequence });
      try {
        const { header, project } = fromRecoveryRecords(records);
        validate(project);
        const { projectName, savedAt, trackCount, noteCount } = header;
        return { offer: { copyId: candidate.copyId, projectName, savedAt, trackCount, noteCount }, project };
      } catch (error) {
        console.warn('[Recovery] A stored copy could not be read', error);
      }
    }
    return null;
  };

  const scan = async () => {
    const copies = new Map<string, number[]>();
    for (const { copyId, sequence } of await backend.list()) {
      if (pageIdOfCopy(copyId) !== pageId) copies.set(copyId, [...copies.get(copyId) ?? [], sequence]);
    }
    const orphaned = new Set(await presence.claim([...new Set([...copies.keys()].map(pageIdOfCopy))]));
    const candidates: Candidate[] = [];
    for (const [copyId, sequences] of copies) {
      if (!orphaned.has(pageIdOfCopy(copyId))) continue;
      sequences.sort((a, b) => b - a);
      let savedAt: number | null = null;
      let newerFormat = false;
      for (const sequence of sequences) {
        const header = await backend.readHeader({ copyId, sequence });
        if (!isRecoveryHeader(header)) continue;
        newerFormat = header.formatVersion > RECOVERY_FORMAT_VERSION;
        savedAt = header.savedAt;
        break;
      }
      // 더 새로운 버전의 앱이 쓴 사본은 지우지도 제안하지도 않습니다.
      if (newerFormat) continue;
      if (savedAt === null) await drop(copyId);
      else candidates.push({ copyId, sequences, savedAt });
    }
    candidates.sort((a, b) => b.savedAt - a.savedAt);
    for (const extra of candidates.slice(MAX_ORPHANED_COPIES)) await discard(extra.copyId);
    queue = candidates.slice(0, MAX_ORPHANED_COPIES);
  };

  /** 다음으로 제안할 사본. 없으면 잠근 것을 풀고 null을 돌려줍니다. */
  const next = async (): Promise<RecoveryOffer | null> => {
    while (queue.length > 0) {
      const loaded = await load(queue[0]);
      if (loaded) return loaded.offer;
      await drop(queue.shift()!.copyId);
    }
    presence.release();
    return null;
  };

  return {
    async start(): Promise<RecoveryOffer | null> {
      await scan();
      return next();
    },
    /** 복구할 프로젝트를 다시 읽습니다. 원본은 여기서 지우지 않습니다. */
    async take(): Promise<Project | null> {
      const loaded = queue.length > 0 ? await load(queue[0]) : null;
      if (loaded) {
        // 남은 사본은 다른 탭이 제안할 수 있게 풀고, 아직 지우지 않은 원본의 페이지만 잠근 채 둡니다.
        presence.release(pageIdOfCopy(queue[0].copyId));
        queue = [];
      }
      return loaded?.project ?? null;
    },
    async discardAndContinue(): Promise<RecoveryOffer | null> {
      const candidate = queue.shift();
      if (candidate) await discard(candidate.copyId);
      return next();
    },
    /** 나중에 정하기: 사본을 남기고 다음 시작에 다시 제안합니다. */
    later(): void {
      queue = [];
      presence.release();
    },
  };
}
