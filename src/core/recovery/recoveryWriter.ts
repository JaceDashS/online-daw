/**
 * 언제 복구 사본을 쓰고 지울지 정합니다.
 *
 * 문서(프로젝트를 통째로 바꾼 뒤의 한 덩어리)마다 copyId가 따로 있어, 다른 파일을 열어도 앞 문서의 사본을 덮어쓰지 않습니다.
 * 쓰기와 삭제는 요청한 순서대로 트랜잭션이 만들어지므로 늦은 쓰기가 삭제를 앞지르지 않습니다.
 */
import type { Project } from '../../types/project';
import { toRecoveryRecords } from './recoveryRecords';
import type { RecoveryBackend, RecoveryWrite } from './recoveryStore';

/** 마지막 편집 뒤 이만큼 조용하면 저장합니다. 근거: docs/design/app/70-project-recovery.md */
export const RECOVERY_DEBOUNCE_MS = 1000;
/** 편집이 이어져도 이 시간 안에는 저장합니다. */
export const RECOVERY_MAX_WAIT_MS = 5000;

export interface RecoveryWriterOptions {
  backend: RecoveryBackend;
  /** 페이지를 여는 때마다 새로 만드는 ID */
  pageId: string;
  project: Project;
  onFailure(error: unknown): void;
  now?: () => number;
  setTimer?: (callback: () => void, delay: number) => unknown;
  clearTimer?: (timer: unknown) => void;
  debounceMs?: number;
  maxWaitMs?: number;
}

export interface RecoverySave {
  /** 파일 저장이 성공했을 때만 부릅니다. 취소하거나 실패하면 부르지 않습니다. */
  done(projectName?: string): void;
}

interface RecoveryDocument {
  copyId: string;
  project: Project;
  name: string | null;
  revision: number;
  /** 저장소에 커밋된 리비전 */
  storedRevision: number;
  /** 사용자가 파일로 저장한 리비전 */
  savedRevision: number;
  nextSequence: number;
  committedSequence: number;
  pendingSince: number | null;
  lastEditAt: number;
  writing: RecoveryWrite | null;
  /** 페이지가 사라지기 전에 서둘러 쓴 리비전 */
  urgentRevision: number;
  /** 복구해 온 원본 사본. 내용이 다시 안전해진 뒤에 지웁니다. */
  adopted: string[];
}

export function createRecoveryWriter({
  backend, pageId, project, onFailure,
  now = Date.now,
  setTimer = (callback, delay) => setTimeout(callback, delay),
  clearTimer = timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
  debounceMs = RECOVERY_DEBOUNCE_MS,
  maxWaitMs = RECOVERY_MAX_WAIT_MS,
}: RecoveryWriterOptions) {
  let documentCount = 0;
  let timer: unknown = null;
  let failing = false;

  const createDocument = (content: Project): RecoveryDocument => ({
    copyId: `${pageId}.${++documentCount}`,
    project: content,
    name: null,
    revision: 0,
    storedRevision: 0,
    savedRevision: 0,
    nextSequence: 1,
    committedSequence: 0,
    pendingSince: null,
    lastEditAt: 0,
    writing: null,
    urgentRevision: 0,
    adopted: [],
  });
  let current = createDocument(project);

  const isUnstored = (target: RecoveryDocument) =>
    target.revision > Math.max(target.storedRevision, target.savedRevision);
  const projectName = (target: RecoveryDocument) => target.name
    || target.project.midiFileName?.replace(/\.midi?$/i, '') || 'Untitled project';

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const arm = (delay: number) => {
    timer ??= setTimer(tick, delay);
  };
  // 타이머는 편집마다 다시 만들지 않고, 만료될 때 남은 시간을 계산합니다.
  const tick = () => {
    timer = null;
    if (!isUnstored(current) || current.writing) return;
    const due = Math.min(current.lastEditAt + debounceMs, (current.pendingSince ?? 0) + maxWaitMs);
    const wait = due - now();
    if (wait > 0) arm(wait);
    else write(current);
  };

  const discard = (copyIds: string[]) => {
    // 지우지 못해도 편집에는 영향이 없고, 다음 시작에서 한 번 더 제안될 뿐입니다.
    void backend.remove(copyIds).catch(() => {});
  };
  const discardAdopted = (target: RecoveryDocument) => {
    if (target.adopted.length === 0) return;
    discard(target.adopted);
    target.adopted = [];
  };

  function write(target: RecoveryDocument, immediate = false): void {
    const revision = target.revision;
    const sequence = target.nextSequence++;
    target.pendingSince = null;
    const fail = (error: unknown) => {
      if (!failing) {
        failing = true;
        onFailure(error);
      }
    };
    let handle: RecoveryWrite;
    try {
      const records = toRecoveryRecords(target.project, projectName(target), now());
      handle = backend.write({ copyId: target.copyId, sequence }, records, target.committedSequence, immediate);
    } catch (error) {
      fail(error);
      return;
    }
    target.writing = handle;
    if (immediate) target.urgentRevision = revision;
    handle.done.then(() => {
      failing = false;
      target.committedSequence = Math.max(target.committedSequence, sequence);
      target.storedRevision = Math.max(target.storedRevision, revision);
      discardAdopted(target);
    }, (error) => {
      // 더 급한 쓰기로 대신한 것은 실패가 아닙니다.
      if (target.writing === handle) fail(error);
    }).finally(() => {
      if (target.writing !== handle) return;
      target.writing = null;
      // 실패한 내용은 다음 편집이나 화면이 숨겨질 때 다시 시도합니다. 바뀐 것이 없으면 아무 일도 하지 않습니다.
      if (target === current && target.revision > revision && isUnstored(target)) arm(debounceMs);
    });
  }

  /** 기다리지 않고 지금 씁니다. immediate는 페이지가 사라질 때 씁니다. */
  const flush = (immediate = false) => {
    if (!isUnstored(current)) return;
    if (current.writing) {
      // 같은 내용을 이미 서둘러 쓰는 중이면 처음부터 다시 쓰지 않습니다.
      if (!immediate || current.urgentRevision === current.revision) return;
      const pending = current.writing;
      current.writing = null;
      pending.abort();
    }
    stopTimer();
    write(current, immediate);
  };

  return {
    edit(): void {
      const time = now();
      current.revision++;
      current.lastEditAt = time;
      current.pendingSince ??= time;
      arm(debounceMs);
    },
    /** 프로젝트가 통째로 바뀌었습니다. 앞 문서의 남은 변경을 먼저 자기 사본에 씁니다. */
    replaceDocument(content: Project): void {
      stopTimer();
      if (isUnstored(current)) write(current);
      current = createDocument(content);
    },
    setName(name: string): void {
      current.name = name;
    },
    /** 복구한 프로젝트를 저장하지 않은 상태로 두고 바로 다시 씁니다. */
    adopt(copyId: string, name: string): void {
      current.name = name;
      current.adopted.push(copyId);
      current.revision++;
      stopTimer();
      write(current);
    },
    beginSave(): RecoverySave {
      const target = current;
      const revision = target.revision;
      return {
        done(name) {
          if (name) target.name = name;
          target.savedRevision = Math.max(target.savedRevision, revision);
          // 저장한 뒤의 편집이 있으면 사본을 지우지 않고 새 내용으로 바꿉니다.
          if (target.revision > revision) {
            if (target === current) flush();
            return;
          }
          if (target === current) stopTimer();
          // 지운 사본을 keepFrom의 기준으로 남기지 않습니다.
          target.committedSequence = 0;
          target.storedRevision = 0;
          discard([target.copyId]);
          discardAdopted(target);
        },
      };
    },
    flush,
    hasUnsavedChanges: () => current.revision > current.savedRevision,
  };
}

export type RecoveryWriter = ReturnType<typeof createRecoveryWriter>;
