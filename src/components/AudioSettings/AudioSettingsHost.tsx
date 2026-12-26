import React, { useEffect, useSyncExternalStore } from 'react';
import AudioSettingsDialog from './AudioSettingsDialog';
import { startAudioDevices } from '../../core/audio/startAudioDevices';
import { isAudioSettingsOpen, setAudioSettingsOpen, subscribeAudioSettings } from '../../utils/audioSettingsWindow';

const close = () => setAudioSettingsOpen(false);

/** 저장한 장치를 시작 때 되살리고, 요청이 있으면 설정 창을 그립니다. */
const AudioSettingsHost: React.FC = () => {
  const open = useSyncExternalStore(subscribeAudioSettings, isAudioSettingsOpen, isAudioSettingsOpen);
  useEffect(() => startAudioDevices(), []);

  return open ? <AudioSettingsDialog onClose={close} /> : null;
};

export default AudioSettingsHost;
