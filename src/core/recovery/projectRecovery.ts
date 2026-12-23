/**
 * 복구 기능을 앱에 연결합니다. 페이지를 여는 때마다 하나만 만듭니다.
 */
import { checkLoadableProject, getProject, setProject } from '../../store/projectState';
import { getCollaborationManager } from '../sync/collaborationSession';
import { generateUUID } from '../sync/utils/uuid';
import { isPartyTimeEnabled } from '../../utils/partyTime';
import { showWarning } from '../../utils/toastStore';
import { detectProjectChanges, type ChangeDetector } from './recoveryChangeDetector';
import { createPagePresence } from './pagePresence';
import { createRecoveryOffers, type RecoveryOffer } from './recoveryOffers';
import { createRecoveryBackend } from './recoveryStore';
import { createRecoveryWriter, type RecoverySave, type RecoveryWriter } from './recoveryWriter';

interface Recovery {
  writer: RecoveryWriter;
  detector: ChangeDetector;
  offers: ReturnType<typeof createRecoveryOffers>;
}

let recovery: Recovery | null = null;
let offer: RecoveryOffer | null = null;
let checked = false;
let busy = false;
const listeners = new Set<() => void>();

const publish = (next: RecoveryOffer | null) => {
  offer = next;
  listeners.forEach(listener => listener());
};

export const isCollaborationGuest = () => {
  const manager = getCollaborationManager();
  return manager?.getRoomCode() != null && !manager.getIsHost();
};

/** 첫 편집보다 먼저 불러야 합니다. */
export function startProjectRecovery(): void {
  if (recovery) return;
  const pageId = generateUUID();
  const backend = createRecoveryBackend();
  const writer = createRecoveryWriter({
    backend,
    pageId,
    project: getProject(),
    onFailure(error) {
      console.warn('[Recovery] Could not store the recovery copy', error);
      showWarning('Unsaved work could not be backed up on this device. Editing still works; save the project to keep it.', 10000);
    },
  });
  const detector = detectProjectChanges({
    onEdit: writer.edit,
    onReplace: writer.replaceDocument,
    isGuest: isCollaborationGuest,
    isMixerAnimating: isPartyTimeEnabled,
  });
  const offers = createRecoveryOffers({
    backend,
    pageId,
    presence: createPagePresence(pageId),
    validate: checkLoadableProject,
    onUnreadable: () => showWarning('A recovery copy could not be read and was removed.', 10000),
  });
  recovery = { writer, detector, offers };

  // 탭을 바꿀 때는 나눠 쓰고, 페이지가 사라질 때는 한 번에 보냅니다.
  // pagehide에서 시작한 쓰기는 끝나기 전에 버려질 수 있어 beforeunload에서 먼저 시작합니다.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') writer.flush();
  });
  window.addEventListener('beforeunload', () => writer.flush(true));
  window.addEventListener('pagehide', () => writer.flush(true));
}

export function subscribeRecoveryOffer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getRecoveryOffer = () => offer;

/** 여러 번 불러도 페이지당 한 번만 확인합니다. */
export function checkForRecoveryOffer(): void {
  if (!recovery || checked) return;
  checked = true;
  // 저장소를 쓸 수 없으면 제안할 것도 없습니다. 저장 실패 알림은 첫 편집의 저장에서 냅니다.
  recovery.offers.start().then(publish, error => console.warn('[Recovery] Could not look for recovery copies', error));
}

async function answer(work: () => Promise<RecoveryOffer | null>): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    publish(await work());
  } catch (error) {
    console.warn('[Recovery] Could not use the recovery copy', error);
    showWarning('The recovery copy could not be opened. It was kept for the next start.', 10000);
    recovery?.offers.later();
    publish(null);
  } finally {
    busy = false;
  }
}

export function recoverOfferedProject(): Promise<void> {
  return answer(async () => {
    const source = offer;
    if (!recovery || !source) return null;
    if (getCollaborationManager()?.getRoomCode() != null) {
      showWarning('Leave the collaboration session before recovering a project.');
      recovery.offers.later();
      return null;
    }
    const project = await recovery.offers.take();
    if (!project) return recovery.offers.discardAndContinue();
    setProject(project);
    recovery.writer.adopt(source.copyId, source.projectName);
    return null;
  });
}

export function discardOfferedProject(): Promise<void> {
  return answer(async () => (recovery ? recovery.offers.discardAndContinue() : null));
}

export function postponeRecovery(): void {
  if (busy) return;
  recovery?.offers.later();
  publish(null);
}

/** 파일 저장을 시작할 때 부르고, 성공하면 done을 부릅니다. */
export const beginRecoverySave = (): RecoverySave => recovery?.writer.beginSave() ?? { done() {} };

export const nameRecoveryDocument = (name: string): void => recovery?.writer.setName(name);

export function loadWithoutEdits(work: () => void): void {
  if (recovery) recovery.detector.runWithoutEdits(work);
  else work();
}
