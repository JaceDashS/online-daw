import React, { useEffect, useRef, useState } from 'react';
import styles from './AudioSettings.module.css';
import modalStyles from '../Toolbar/SaveLoadButtons.module.css';
import DeviceSelect from './DeviceSelect';
import { monitorStream, openMicrophone, type MicMonitor } from '../../core/audio/micMonitor';

interface Props {
  devices: MediaDeviceInfo[];
  deviceId: string;
  onDeviceChange: (deviceId: string) => void;
  /** 권한을 받은 뒤에야 장치 이름이 보입니다. */
  onPermissionGranted: () => void;
  onInputLatency: (seconds: number | null) => void;
}

const describeFailure = (error: unknown) => (error as DOMException)?.name === 'NotAllowedError'
  ? 'Microphone access was refused. Allow the microphone for this app in your browser or system settings.'
  : 'The microphone could not be opened.';

const InputDeviceSection: React.FC<Props> = ({ devices, deviceId, onDeviceChange, onPermissionGranted, onInputLatency }) => {
  const [active, setActive] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const monitorRef = useRef<MicMonitor | null>(null);
  const requestRef = useRef(0);
  const frameRef = useRef(0);
  const levelRef = useRef(0);
  const meterRef = useRef<HTMLDivElement>(null);
  const fillRef = useRef<HTMLDivElement>(null);

  const release = () => {
    requestRef.current++;
    cancelAnimationFrame(frameRef.current);
    monitorRef.current?.stop();
    monitorRef.current = null;
    levelRef.current = 0;
  };
  // 창을 닫으면 마이크를 놓습니다.
  useEffect(() => release, []);

  const draw = () => {
    const monitor = monitorRef.current;
    if (!monitor) return;
    // 짧은 소리도 눈에 보이도록 봉우리는 바로 올리고 천천히 내린다.
    levelRef.current = Math.max(monitor.readLevel(), levelRef.current * 0.95);
    const percent = Math.round(levelRef.current * 100);
    if (fillRef.current) fillRef.current.style.width = `${percent}%`;
    meterRef.current?.setAttribute('aria-valuenow', String(percent));
    frameRef.current = requestAnimationFrame(draw);
  };

  const start = async (id: string) => {
    release();
    const request = requestRef.current;
    setMessage(null);
    try {
      const { stream, missing } = await openMicrophone(id);
      // 여는 동안 창이 닫혔거나 다시 눌렀으면 바로 놓습니다.
      if (request !== requestRef.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      monitorRef.current = monitorStream(stream);
      setActive(true);
      if (missing) setMessage('The saved input device is not available. The system microphone is used.');
      const settings = stream.getAudioTracks()[0]?.getSettings() as { latency?: number } | undefined;
      onInputLatency(settings?.latency ?? null);
      onPermissionGranted();
      draw();
    } catch (error) {
      if (request !== requestRef.current) return;
      setActive(false);
      setMessage(describeFailure(error));
    }
  };

  const stop = () => {
    release();
    setActive(false);
  };

  return (
    <section className={styles.section}>
      <DeviceSelect
        label="Input device"
        kind="audioinput"
        devices={devices}
        value={deviceId}
        onChange={(id) => {
          onDeviceChange(id);
          if (active) void start(id);
        }}
      />
      <div className={styles.row}>
        <button type="button" className={modalStyles.modalButtonCancel} onClick={() => (active ? stop() : void start(deviceId))}>
          {active ? 'Stop microphone' : 'Use microphone'}
        </button>
        {active && (
          <div ref={meterRef} className={styles.meter} role="meter" aria-label="Input level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}>
            <div ref={fillRef} className={styles.meterFill} />
          </div>
        )}
      </div>
      {!active && <p className={modalStyles.modalHint}>Device names appear after you allow the microphone.</p>}
      {message && <p className={styles.warning} role="alert">{message}</p>}
    </section>
  );
};

export default InputDeviceSection;
