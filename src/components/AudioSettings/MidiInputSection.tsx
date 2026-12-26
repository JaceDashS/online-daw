import React, { useSyncExternalStore } from 'react';
import styles from './AudioSettings.module.css';
import modalStyles from '../Toolbar/SaveLoadButtons.module.css';
import { describeMidiState } from '../Toolbar/describeMidiState';
import { midiInput } from '../../core/midi-input/midiSession';
import { requestMidiMenu } from '../../utils/audioSettingsWindow';

/** 장치 선택은 MIDI 메뉴에 두고, 여기서는 상태를 보여 주고 그 메뉴로 잇습니다. */
const MidiInputSection: React.FC = () => {
  const state = useSyncExternalStore(midiInput.subscribe, midiInput.getState, midiInput.getState);

  return (
    <section className={styles.section}>
      <div className={styles.field}>
        <span className={styles.label}>MIDI input</span>
        <button type="button" className={modalStyles.modalButtonCancel} onClick={requestMidiMenu}>
          Open MIDI input
        </button>
      </div>
      <p className={styles.value} data-testid="midi-input-status">{describeMidiState(state).label}</p>
    </section>
  );
};

export default MidiInputSection;
