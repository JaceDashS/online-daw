import React, { useState } from 'react';
import styles from './TrackList.module.css';

export type NewTrackKind = 'instrument' | 'audio';

/** + 버튼은 그 자리에서 악기 트랙과 오디오 트랙 중 하나를 고르게 합니다. */
export const AddTrackButton: React.FC<{ onAdd: (kind: NewTrackKind) => void }> = ({ onAdd }) => {
  const [open, setOpen] = useState(false);
  const choose = (kind: NewTrackKind) => {
    setOpen(false);
    onAdd(kind);
  };
  return (
    <div
      className={styles.addTrackButtonContainer}
      onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    >
      {open ? (
        <div className={styles.addTrackChoices} role="group" aria-label="Add Track">
          <button className={styles.addTrackChoice} onClick={() => choose('instrument')} autoFocus>Instrument</button>
          <button className={styles.addTrackChoice} onClick={() => choose('audio')}>Audio</button>
        </div>
      ) : (
        <button className={styles.addTrackButton} onClick={() => setOpen(true)} title="Add Track" aria-expanded={false}>
          +
        </button>
      )}
    </div>
  );
};
