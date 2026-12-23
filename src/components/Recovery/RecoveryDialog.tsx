import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import styles from './RecoveryDialog.module.css';
import {
  checkForRecoveryOffer,
  discardOfferedProject,
  getRecoveryOffer,
  postponeRecovery,
  recoverOfferedProject,
  subscribeRecoveryOffer,
} from '../../core/recovery/projectRecovery';

const count = (value: number, unit: string) => `${value.toLocaleString('en-US')} ${unit}${value === 1 ? '' : 's'}`;

/** 저장하지 못한 작업이 남아 있으면 복구할지 묻는다. */
const RecoveryDialog: React.FC = () => {
  const offer = useSyncExternalStore(subscribeRecoveryOffer, getRecoveryOffer);
  const panel = useRef<HTMLDivElement>(null);
  const open = offer !== null;

  useEffect(() => checkForRecoveryOffer(), []);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const keydown = (event: KeyboardEvent) => {
      // 대화상자가 열린 동안 전역 단축키가 뒤의 프로젝트를 고치지 않게 한다.
      event.stopImmediatePropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        postponeRecovery();
        return;
      }
      if (event.key !== 'Tab') return;
      const nodes = Array.from(panel.current?.querySelectorAll<HTMLElement>('button') ?? []);
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const inside = panel.current?.contains(document.activeElement);
      if (event.shiftKey && (document.activeElement === first || !inside)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !inside)) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener('keydown', keydown, true);
    return () => {
      window.removeEventListener('keydown', keydown, true);
      previous?.focus();
    };
  }, [open]);

  // 다음 사본으로 바뀔 때도 기본 버튼에 초점을 둔다.
  useEffect(() => {
    panel.current?.querySelector<HTMLElement>('[data-recovery-default]')?.focus();
  }, [offer?.copyId]);

  if (!offer) return null;

  return createPortal(
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-recovery-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) postponeRecovery();
      }}
    >
      <div ref={panel} className={styles.modal}>
        <div className={styles.header}>
          <h2 id="project-recovery-title" className={styles.title}>Recover unsaved work</h2>
          <button type="button" className={styles.close} onClick={postponeRecovery} aria-label="Decide later">×</button>
        </div>
        <div className={styles.body}>
          <p className={styles.name}>{offer.projectName}</p>
          <p>Kept {new Date(offer.savedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</p>
          <p>{count(offer.trackCount, 'track')}, {count(offer.noteCount, 'note')}</p>
          <p className={styles.hint}>This copy is stored only in this browser on this device.</p>
        </div>
        <div className={styles.footer}>
          <button type="button" className={styles.discard} onClick={() => void discardOfferedProject()}>Discard</button>
          <button type="button" className={styles.recover} data-recovery-default onClick={() => void recoverOfferedProject()}>
            Recover
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default RecoveryDialog;
