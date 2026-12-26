import React, { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { answerSoundLoss, isAskingSoundLoss, subscribeSoundLoss } from '../../core/sounds/soundLoss';
import styles from './SaveLoadButtons.module.css';

const SoundLossDialog: React.FC = () => {
  const open = useSyncExternalStore(subscribeSoundLoss, isAskingSoundLoss);
  if (!open) return null;
  return createPortal(
    <div className={styles.modalOverlay} onClick={() => answerSoundLoss(false)}>
      <div
        className={styles.modalContent}
        role="alertdialog"
        aria-modal="true"
        aria-label="Unsaved sound will be lost"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => { if (event.key === 'Escape') answerSoundLoss(false); }}
      >
        <div className={styles.modalHeader}><h3>Unsaved sound will be lost</h3></div>
        <div className={styles.modalBody}>
          <p>This project has sound that has not been saved to disk. Replacing the project deletes it.</p>
        </div>
        <div className={styles.modalFooter}>
          <button type="button" className={styles.modalButtonCancel} onClick={() => answerSoundLoss(false)} autoFocus>
            Cancel
          </button>
          <button type="button" className={styles.modalButtonConfirm} onClick={() => answerSoundLoss(true)}>
            Replace anyway
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default SoundLossDialog;
