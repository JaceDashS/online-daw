import React, { useState } from 'react';
import styles from './SaveLoadButtons.module.css';
import { MAX_TRACKS } from '../../core/midi/importPlan';
import type { Project } from '../../types/project';

interface ImportTracksDialogProps {
  /** 가져올 MIDI 파일에서 읽은 프로젝트 */
  source: Project;
  onImport: (trackIds: ReadonlySet<string>) => void;
  onCancel: () => void;
}

/** 트랙 수가 상한을 넘는 MIDI 파일에서 가져올 트랙을 고릅니다. */
const ImportTracksDialog: React.FC<ImportTracksDialogProps> = ({ source, onImport, onCancel }) => {
  const [selected, setSelected] = useState(() => new Set(source.tracks.slice(0, MAX_TRACKS).map(track => track.id)));
  const noteCount = (trackId: string) => source.midiParts
    .filter(part => part.trackId === trackId)
    .reduce((sum, part) => sum + part.notes.length, 0);

  const toggle = (trackId: string) => {
    const next = new Set(selected);
    if (!next.delete(trackId)) next.add(trackId);
    setSelected(next);
  };

  return (
    <div className={styles.modalOverlay} onClick={onCancel}>
      <div
        className={styles.modalContent}
        role="dialog"
        aria-modal="true"
        aria-label="Choose tracks to import"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}
      >
        <div className={styles.modalHeader}><h3>Choose tracks to import</h3></div>
        <div className={styles.modalBody}>
          <p>
            This file has {source.tracks.length} tracks, and a project holds up to {MAX_TRACKS}.
            {' '}{selected.size} selected. Tracks you leave out are not imported.
          </p>
          <div className={styles.modalTrackList}>
            {source.tracks.map(track => (
              <label key={track.id} className={styles.modalCheckboxLabel}>
                <input
                  type="checkbox"
                  className={styles.modalCheckbox}
                  checked={selected.has(track.id)}
                  disabled={!selected.has(track.id) && selected.size >= MAX_TRACKS}
                  onChange={() => toggle(track.id)}
                />
                <span>{track.name} ({noteCount(track.id)} {noteCount(track.id) === 1 ? 'note' : 'notes'})</span>
              </label>
            ))}
          </div>
        </div>
        <div className={styles.modalFooter}>
          <button type="button" className={styles.modalButtonCancel} onClick={onCancel} autoFocus>Cancel</button>
          <button
            type="button"
            className={styles.modalButtonConfirm}
            disabled={selected.size === 0}
            onClick={() => onImport(selected)}
          >
            Import
          </button>
        </div>
      </div>
    </div>
  );
};

export default ImportTracksDialog;
