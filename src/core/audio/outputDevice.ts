/**
 * 고른 출력 장치를 살아 있는 모든 `AudioContext`(재생, 미리듣기)에 적용합니다.
 */
import { getAudioDeviceSettings } from '../../utils/audioDeviceSettings';
import { showWarning } from '../../utils/toastStore';

type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };

const contexts = new Set<SinkContext>();
let missingWarned = false;

export const supportsOutputSelection = (): boolean =>
  typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype;

/** 장치 목록에 ID가 없어 확인할 수 없으면 저장한 값을 그대로 씁니다. */
export function resolveDevice(
  storedId: string,
  devices: ReadonlyArray<{ kind: string; deviceId: string }>,
  kind: 'audioinput' | 'audiooutput',
): { deviceId: string; missing: boolean } {
  const ids = devices.filter(device => device.kind === kind && device.deviceId).map(device => device.deviceId);
  const missing = storedId !== '' && ids.length > 0 && !ids.includes(storedId);
  return { deviceId: missing ? '' : storedId, missing };
}

function warnMissingOutput(): void {
  if (missingWarned) return;
  missingWarned = true;
  showWarning('The saved output device is not available. Sound plays on the system output.', 10000);
}

async function apply(context: SinkContext, deviceId: string): Promise<void> {
  if (!context.setSinkId || context.state === 'closed') return;
  try {
    await context.setSinkId(deviceId);
  } catch (error) {
    if (!deviceId || !contexts.has(context)) return;
    console.warn('[outputDevice] Could not use the saved output device', error);
    warnMissingOutput();
    await context.setSinkId('').catch(() => {});
  }
}

export function attachOutputDevice(context: AudioContext): void {
  contexts.add(context);
  const { outputDeviceId } = getAudioDeviceSettings();
  if (outputDeviceId) void apply(context, outputDeviceId);
}

export function detachOutputDevice(context: AudioContext): void {
  contexts.delete(context);
}

/** 저장한 장치를 다시 적용합니다. 장치가 빠졌으면 시스템 출력으로 돌립니다. */
export async function refreshOutputDevice(): Promise<void> {
  if (!supportsOutputSelection()) return;
  const stored = getAudioDeviceSettings().outputDeviceId;
  const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? [];
  const { deviceId, missing } = resolveDevice(stored, devices, 'audiooutput');
  if (missing) warnMissingOutput();
  else missingWarned = false;
  await Promise.all([...contexts].map(context => apply(context, deviceId)));
}
