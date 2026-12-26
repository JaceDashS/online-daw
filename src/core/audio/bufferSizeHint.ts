import { readAudioBufferSize } from '../../domain/projectSettings';
import { getProject } from '../../store/projectState';
import { getAudioDeviceSettings, updateAudioDeviceSettings } from '../../utils/audioDeviceSettings';
import { setAudioSettingsOpen } from '../../utils/audioSettingsWindow';
import { showToast } from '../../utils/toastStore';

const HINT_FROM_SIZE = 1024;

/** MIDI 키보드를 쓰거나 녹음을 켤 때 부릅니다. 버퍼가 클 때 이 컴퓨터에서 한 번만 알립니다. */
export function showBufferSizeHintOnce(): void {
  if (readAudioBufferSize(getProject()) < HINT_FROM_SIZE || getAudioDeviceSettings().bufferHintShown) return;
  updateAudioDeviceSettings({ bufferHintShown: true });
  showToast('A smaller buffer size reduces the delay when you play or record live.', 'info', 15000, {
    label: 'Open settings',
    onClick: () => setAudioSettingsOpen(true),
  });
}
