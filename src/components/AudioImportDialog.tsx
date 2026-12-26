import React, { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { getAudioImport, subscribeAudioImport } from '../core/sounds/audioImportRun';
import styles from './Toolbar/SaveLoadButtons.module.css';

/** 가져오는 동안의 진행과 취소 */
const AudioImportDialog: React.FC = () => {
  const progress = useSyncExternalStore(subscribeAudioImport, getAudioImport);
  if (!progress) return null;
  const { fileName, index, count, fraction, cancel } = progress;
  return createPortal(
    <div className={styles.modalOverlay}>
      <div
        className={styles.modalContent}
        role="dialog"
        aria-modal="true"
        aria-label="Importing audio"
        onKeyDown={event => { if (event.key === 'Escape') cancel(); }}
      >
        <div className={styles.modalHeader}><h3>Importing audio</h3></div>
        <div className={styles.modalBody}>
          <p>{fileName}{count > 1 ? ` (${index + 1} of ${count})` : ''}</p>
          <progress value={fraction} max={1} aria-label="Import progress" style={{ width: '100%' }} />
        </div>
        <div className={styles.modalFooter}>
          <button type="button" className={styles.modalButtonCancel} onClick={cancel} autoFocus>Cancel</button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default AudioImportDialog;
