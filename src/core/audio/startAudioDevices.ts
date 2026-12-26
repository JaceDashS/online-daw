/** 앱을 시작할 때 저장한 장치가 있는지 확인하고, 장치가 바뀔 때 다시 맞춥니다. */
import { getAudioDeviceSettings } from '../../utils/audioDeviceSettings';
import { showWarning } from '../../utils/toastStore';
import { refreshOutputDevice, resolveDevice } from './outputDevice';

let started = false;

export function startAudioDevices(): void {
  if (started || !navigator.mediaDevices) return;
  started = true;
  navigator.mediaDevices.addEventListener('devicechange', () => void refreshOutputDevice());
  void refreshOutputDevice();
  void navigator.mediaDevices.enumerateDevices().then((devices) => {
    if (resolveDevice(getAudioDeviceSettings().inputDeviceId, devices, 'audioinput').missing) {
      showWarning('The saved input device is not available. The system microphone is used.', 10000);
    }
  }).catch(() => {});
}
