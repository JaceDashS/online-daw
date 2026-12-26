import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import styles from './MidiInputControl.module.css';
import { midiInput, prepareLiveTrack, setLiveSelection } from '../../core/midi-input/midiSession';
import { describeMidiState } from './describeMidiState';
import { setAudioSettingsOpen, subscribeMidiMenuRequest } from '../../utils/audioSettingsWindow';
import { useUIState } from '../../store/uiStore';

const FLASH_MS = 120;

/** 녹음 버튼 옆의 MIDI 입력 상태와 장치 선택. 메뉴를 열 때 처음으로 권한을 묻습니다. */
const MidiInputControl: React.FC = () => {
  const state = useSyncExternalStore(midiInput.subscribe, midiInput.getState, midiInput.getState);
  const { selectedTrackId } = useUIState();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const dotRef = useRef<HTMLSpanElement>(null);
  const { label, text } = describeMidiState(state);

  useEffect(() => {
    void midiInput.autoConnect();
  }, []);

  useEffect(() => setLiveSelection(selectedTrackId), [selectedTrackId]);

  // 노트 표시는 연주 중에 React를 다시 그리지 않도록 DOM 속성만 바꾼다.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = midiInput.onMessage(message => {
      if (message.type !== 'noteOn') return;
      dotRef.current?.setAttribute('data-flash', 'true');
      clearTimeout(timer);
      timer = setTimeout(() => dotRef.current?.removeAttribute('data-flash'), FLASH_MS);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key !== 'Escape' : rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  // 설정 창에서 넘어오면 메뉴를 열고 포커스를 옮긴다. 창이 닫히며 포커스를 되돌린 다음이어야 한다.
  useEffect(() => subscribeMidiMenuRequest(() => {
    setOpen(true);
    const { status } = midiInput.getState();
    if (status === 'idle' || status === 'denied') void midiInput.connect();
    else void prepareLiveTrack();
    setTimeout(() => rootRef.current?.querySelector('button')?.focus());
  }), []);

  const toggle = () => {
    setOpen(!open);
    if (open) return;
    if (state.status === 'idle' || state.status === 'denied') void midiInput.connect();
    else void prepareLiveTrack();
  };

  return (
    <div className={styles.midiInput} ref={rootRef}>
      <button
        className={styles.button}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={label}
        data-midi-status={state.status}
        onClick={toggle}
      >
        <span>MIDI</span>
        <span className={styles.dot} ref={dotRef} aria-hidden="true" />
      </button>
      {open && (
        <div className={styles.menu} role="dialog" aria-label="MIDI input">
          <p className={styles.text} role="status">{text}</p>
          {state.status !== 'unsupported' && (state.devices.length > 0 || state.selectedId !== null) && (
            <label className={styles.device}>
              Input
              <select
                value={state.selectedId ?? ''}
                onChange={event => midiInput.selectDevice(event.target.value || null)}
              >
                <option value="">All inputs</option>
                {state.devices.map(device => <option key={device.id} value={device.id}>{device.name}</option>)}
                {state.selectedId !== null && !state.devices.some(device => device.id === state.selectedId) && (
                  <option value={state.selectedId}>Chosen device (not connected)</option>
                )}
              </select>
            </label>
          )}
          {state.status === 'denied' && (
            <button className={styles.retry} onClick={() => void midiInput.connect()}>Try again</button>
          )}
          <button
            className={styles.retry}
            onClick={event => {
              // 키보드로 눌렀으면 창을 닫은 뒤 MIDI 버튼으로 돌아온다.
              if (event.detail === 0) rootRef.current?.querySelector('button')?.focus();
              setOpen(false);
              setAudioSettingsOpen(true);
            }}
          >
            Audio settings
          </button>
        </div>
      )}
    </div>
  );
};

export default MidiInputControl;
