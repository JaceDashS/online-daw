import React from 'react';
import styles from './CursorModeButton.module.css';

import { isSplitMode } from '../../store/uiStore';

interface CursorModeButtonProps {
  cursorMode: 'splitByKey3Normal' | 'splitByKey3Quantized' | 'splitByAltNormal' | 'splitByAltQuantized' | 'mergeByKey4' | null;
  mergeFlashActive?: boolean;
  duplicateModeActive?: boolean;
  duplicateFlashActive?: boolean;
  hasSelectedParts?: boolean;
  isHoveringPart?: boolean;
  isDraggingPart?: boolean;
  drawActive: boolean;
  onDrawToggle: () => void;
  onSplitToggle: () => void;
  onMergeToggle: () => void;
  onDuplicate?: () => void;
}

const CursorModeButton: React.FC<CursorModeButtonProps> = ({ 
  cursorMode,
  mergeFlashActive,
  duplicateModeActive = false,
  duplicateFlashActive = false,
  hasSelectedParts = false,
  isHoveringPart = false,
  isDraggingPart = false,
  drawActive,
  onDrawToggle,
  onSplitToggle,
  onMergeToggle,
  onDuplicate
}) => {
  const isSplitActive = isSplitMode(cursorMode);
  const isMergeActive = cursorMode === 'mergeByKey4' || mergeFlashActive;
  const isDuplicateActive = duplicateModeActive || duplicateFlashActive;
  
  return (
    <div className={styles.splitMergeButton}>
      <button
        type="button"
        className={`${styles.buttonWrapper} ${styles.drawButton}`}
        aria-pressed={drawActive}
        title="Draw tool (2): drag to add a part, click in the piano roll to add a note"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onDrawToggle}
      >
        <span className={`${styles.buttonText} ${drawActive ? `${styles.active} ${styles.mergeActive}` : ''}`}>Draw</span>
      </button>
      <div className={styles.separator}>|</div>
      <div 
        className={styles.buttonWrapper}
        onClick={onSplitToggle}
      >
        <span className={`${styles.buttonText} ${isSplitActive ? `${styles.active} ${styles.splitActive}` : ''}`}>Split</span>
      </div>
      <div className={styles.separator}>|</div>
      <div 
        className={styles.buttonWrapper}
        onClick={onMergeToggle}
      >
        <span className={`${styles.buttonText} ${isMergeActive ? `${styles.active} ${styles.mergeActive}` : ''}`}>Merge</span>
      </div>
      <div className={styles.separator}>|</div>
      {onDuplicate && (
        <div 
          className={`${styles.buttonWrapper} ${!hasSelectedParts ? styles.disabled : ''} ${(isHoveringPart || isDraggingPart) ? styles.hoveringPart : ''}`}
          onClick={hasSelectedParts ? onDuplicate : undefined}
        >
          <span className={`${styles.buttonText} ${isDuplicateActive ? `${styles.active} ${styles.duplicateActive}` : ''}`}>Duplicate</span>
        </div>
      )}
    </div>
  );
};

export default CursorModeButton;

