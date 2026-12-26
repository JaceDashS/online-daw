import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './AudioSettings.module.css';
import modalStyles from '../Toolbar/SaveLoadButtons.module.css';
import DeviceSelect from './DeviceSelect';
import InputDeviceSection from './InputDeviceSection';
import MidiInputSection from './MidiInputSection';
import { AUDIO_BUFFER_CONSTANTS } from '../../constants/ui';
import { playbackController } from '../../core/audio/PlaybackController';
import { refreshOutputDevice, supportsOutputSelection } from '../../core/audio/outputDevice';
import { useAudioBufferSize } from '../../hooks/useAudioBufferSize';
import { setAudioBufferSize } from '../../store/actions/settingsActions';
import {
  getAudioDeviceSettings,
  MAX_RECORDING_OFFSET_MS,
  updateAudioDeviceSettings,
  type AudioDeviceSettings,
} from '../../utils/audioDeviceSettings';
import { getPlaybackRunning } from '../../utils/playbackTimeStore';
import { getAutomaticRecordingOffsetMs } from '../../utils/recordingOffset';

const FOCUSABLE = 'button:not(:disabled), select:not(:disabled), input:not(:disabled)';

const readEngine = () => {
  const engine = playbackController.getEngine();
  return { ...engine.getLatencyInfo(), pending: engine.isLatencyHintPending() && getPlaybackRunning() };
};

const formatMs = (seconds: number | null) => (seconds === null ? '—' : `${(seconds * 1000).toFixed(1)} ms`);

const AudioSettingsDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const bufferSize = useAudioBufferSize();
  const [latency, setLatency] = useState(readEngine);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [settings, setSettings] = useState<AudioDeviceSettings>(getAudioDeviceSettings);
  const [offsetInput, setOffsetInput] = useState(String(settings.recordingOffsetMs));
  const [inputLatency, setInputLatency] = useState<number | null>(null);
  const loadDevices = useCallback(() => {
    void navigator.mediaDevices?.enumerateDevices().then(setDevices).catch(() => {});
  }, []);

  useEffect(() => {
    loadDevices();
    navigator.mediaDevices?.addEventListener('devicechange', loadDevices);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', loadDevices);
  }, [loadDevices]);

  useEffect(() => {
    // 창을 연 조작으로 컨텍스트를 만들어야 브라우저가 실제 지연을 알려 줍니다.
    void playbackController.getEngine().ensureRunning().catch(() => {});
    const timer = window.setInterval(() => setLatency(readEngine()), 250);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    // 창이 열려 있는 동안에는 뒤의 편집 단축키가 듣지 않게 한다.
    const keydown = (event: KeyboardEvent) => {
      event.stopPropagation();
      if (event.key === 'Escape') onClose();
      if (event.key !== 'Tab' || !panelRef.current) return;
      const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const index = items.indexOf(document.activeElement as HTMLElement);
      event.preventDefault();
      const next = index < 0 ? 0 : (index + (event.shiftKey ? -1 : 1) + items.length) % items.length;
      items[next]?.focus();
    };
    window.addEventListener('keydown', keydown, true);
    return () => {
      window.removeEventListener('keydown', keydown, true);
      previous?.focus();
    };
  }, [onClose]);

  const save = (changes: Partial<AudioDeviceSettings>) => setSettings(updateAudioDeviceSettings(changes));

  const commitOffset = () => {
    const parsed = Math.round(Number(offsetInput));
    const value = offsetInput.trim() === '' || !Number.isFinite(parsed)
      ? 0 : Math.max(-MAX_RECORDING_OFFSET_MS, Math.min(MAX_RECORDING_OFFSET_MS, parsed));
    setOffsetInput(String(value));
    save({ recordingOffsetMs: value });
  };

  const automaticOffset = getAutomaticRecordingOffsetMs({ ...latency, inputLatency });

  return createPortal(
    <div className={modalStyles.modalOverlay} onClick={onClose}>
      <div
        ref={panelRef}
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="audio-settings-title"
        tabIndex={-1}
        onClick={event => event.stopPropagation()}
      >
        <div className={`${modalStyles.modalHeader} ${styles.header}`}>
          <h3 id="audio-settings-title">Audio settings</h3>
          <button type="button" className={styles.close} aria-label="Close audio settings" onClick={onClose}>×</button>
        </div>
        <div className={styles.body}>
          <section className={styles.section}>
            <label className={styles.field}>
              <span className={styles.label}>Buffer size</span>
              <select
                className={modalStyles.modalSelect}
                value={bufferSize}
                onChange={event => {
                  setAudioBufferSize(Number(event.target.value));
                  setLatency(readEngine());
                }}
              >
                {AUDIO_BUFFER_CONSTANTS.BUFFER_SIZES.map(size => <option key={size} value={size}>{size} samples</option>)}
              </select>
            </label>
            <p className={styles.value} data-testid="reported-latency">
              Reported delay: output {formatMs(latency.outputLatency)}, processing {formatMs(latency.baseLatency)}
            </p>
            <p className={modalStyles.modalHint}>A smaller buffer reacts faster; a larger one helps avoid crackling. Saved with the project.</p>
            {latency.pending && <p className={styles.warning} role="status">The new size applies when playback stops.</p>}
          </section>

          <section className={styles.section}>
            {supportsOutputSelection() ? (
              <DeviceSelect
                label="Output device"
                kind="audiooutput"
                devices={devices}
                value={settings.outputDeviceId}
                onChange={(outputDeviceId) => {
                  save({ outputDeviceId });
                  void refreshOutputDevice();
                }}
              />
            ) : (
              <div className={styles.field}>
                <span className={styles.label}>Output device</span>
                <span className={styles.value}>The system output is used.</span>
              </div>
            )}
          </section>

          <InputDeviceSection
            devices={devices}
            deviceId={settings.inputDeviceId}
            onDeviceChange={inputDeviceId => save({ inputDeviceId })}
            onPermissionGranted={loadDevices}
            onInputLatency={setInputLatency}
          />

          <MidiInputSection />

          {/* 창이 keydown 전달을 막으므로 Enter는 폼의 암시적 제출로 받는다. */}
          <form className={styles.section} onSubmit={event => { event.preventDefault(); commitOffset(); }}>
            <label className={styles.field}>
              <span className={styles.label}>Recording offset correction (ms)</span>
              <input
                className={`${modalStyles.modalInput} ${styles.number}`}
                type="number"
                step={1}
                value={offsetInput}
                onChange={event => setOffsetInput(event.target.value)}
                onBlur={commitOffset}
              />
            </label>
            <p className={styles.value} data-testid="recording-offset">
              Automatic {automaticOffset} ms, total {automaticOffset + settings.recordingOffsetMs} ms
            </p>
            <p className={modalStyles.modalHint}>Raise it if recordings sound late, lower it if they sound early.</p>
          </form>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default AudioSettingsDialog;
