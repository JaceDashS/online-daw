import React, { useEffect, useRef, useState } from 'react';
import { calculateLanePositions } from './MidiEditorCalculations';
import { getDrumKeyName } from './drumKeyNames';
import styles from './MidiEditor.module.css';

interface DrumKeysProps {
  onKeyDown: (note: number) => void;
  onKeyUp: (note: number) => void;
  hoveredMidiNote: number | null;
  pressedMidiNotes: ReadonlySet<number>;
}

const lanes = calculateLanePositions();

/** 드럼 트랙의 건반 열입니다. 피아노 롤의 레인과 같은 위치에 소리의 이름을 씁니다. */
export const DrumKeys: React.FC<DrumKeysProps> = ({ onKeyDown, onKeyUp, hoveredMidiNote, pressedMidiNotes }) => {
  const [pressed, setPressed] = useState<number | null>(null);
  const release = useRef<(() => void) | null>(null);

  useEffect(() => {
    const handleRelease = () => release.current?.();
    window.addEventListener('mouseup', handleRelease, true);
    window.addEventListener('blur', handleRelease);
    return () => {
      window.removeEventListener('mouseup', handleRelease, true);
      window.removeEventListener('blur', handleRelease);
      release.current?.();
    };
  }, []);

  const press = (note: number) => {
    release.current?.();
    release.current = () => {
      release.current = null;
      setPressed(null);
      onKeyUp(note);
    };
    setPressed(note);
    onKeyDown(note);
  };

  return (
    <>
      {lanes.map(lane => {
        const name = getDrumKeyName(lane.index);
        const active = pressed === lane.index || pressedMidiNotes.has(lane.index);
        return (
          <div
            key={lane.index}
            data-piano-key={lane.index}
            data-silent={name ? undefined : true}
            className={`${styles.drumKey} ${name ? '' : styles.drumKeySilent} ${hoveredMidiNote === lane.index ? styles.drumKeyHovered : ''} ${active ? styles.drumKeyPressed : ''}`}
            style={{ top: `${lane.top}%`, height: `${lane.height}%` }}
            title={name ? `${name} (${lane.index})` : `No sound (${lane.index})`}
            onMouseDown={() => press(lane.index)}
          >
            {name}
          </div>
        );
      })}
    </>
  );
};
