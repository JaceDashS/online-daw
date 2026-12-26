import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import styles from './MidiInputControl.module.css';
import { midiInput, prepareLiveTrack, setLiveSelection } from '../../core/midi-input/midiSession';
import type { MidiInputState } from '../../core/midi-input/midiInput';
import { useUIState } from '../../store/uiStore';

const FLASH_MS = 120;

function describeMidiState({ status, devices, selectedId }: MidiInputState): { label: string; text: string } {
  if (status === 'unsupported') {
    return { label: 'MIDI input not supported', text: 'This browser has no MIDI input. Use Chrome, Edge, Firefox or the desktop app.' };
  }
  if (status === 'idle') return { label: 'MIDI input not connected', text: 'Connect a MIDI keyboard to play and record.' };
  if (status === 'requesting') return { label: 'Waiting for MIDI permission', text: 'Allow MIDI access in the browser prompt.' };
  if (status === 'denied') {
    return { label: 'MIDI access not allowed', text: 'Allow MIDI devices in the site settings of your browser, then reload or try again.' };
  }
  if (status === 'no-device') {
    return {
      label: 'No MIDI device',
      text: selectedId === null
        ? 'Plug in a MIDI keyboard. It connects by itself.'
        : 'The chosen device is not connected. Plug it in or choose All inputs.',
    };
  }
  const active = devices.filter(device => selectedId === null || device.id === selectedId);
  const name = active.map(device => device.name).join(', ');
  return { label: `MIDI connected: ${name}`, text: `Connected: ${name}. Play to hear the selected track.` };
}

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
        </div>
      )}
    </div>
  );
};

export default MidiInputControl;
