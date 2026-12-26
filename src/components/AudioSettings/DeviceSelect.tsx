import React from 'react';
import styles from './AudioSettings.module.css';
import modalStyles from '../Toolbar/SaveLoadButtons.module.css';
import { resolveDevice } from '../../core/audio/outputDevice';

interface Props {
  label: string;
  kind: 'audioinput' | 'audiooutput';
  devices: MediaDeviceInfo[];
  value: string;
  onChange: (deviceId: string) => void;
}

const DeviceSelect: React.FC<Props> = ({ label, kind, devices, value, onChange }) => {
  // 권한 전에는 ID가 빈 항목만 옵니다. 'default'는 첫 선택지와 같습니다.
  const listed = devices.filter(device => device.kind === kind && device.deviceId && device.deviceId !== 'default');
  const { missing } = resolveDevice(value, devices, kind);
  return (
    <>
      <label className={styles.field}>
        <span className={styles.label}>{label}</span>
        <select className={modalStyles.modalSelect} value={missing ? '' : value} onChange={event => onChange(event.target.value)}>
          <option value="">System default</option>
          {listed.map((device, index) => (
            <option key={device.deviceId} value={device.deviceId}>{device.label || `Device ${index + 1}`}</option>
          ))}
          {/* 이름을 아직 알 수 없는 저장값도 선택된 채로 보여 줍니다. */}
          {!missing && value && !listed.some(device => device.deviceId === value) && <option value={value}>Saved device</option>}
        </select>
      </label>
      {missing && <p className={styles.warning}>The saved device is not connected. The system default is used.</p>}
    </>
  );
};

export default DeviceSelect;
