/**
 * 화면에서 시작한 가져오기 하나의 진행 상태입니다. 진행 창이 구독합니다.
 */
import { showWarning } from '../../utils/toastStore';
import { importAudioFiles, type ImportProgress, type PlaceTarget, type PlacedClip } from './placeSounds';

let current: (ImportProgress & { cancel: () => void }) | null = null;
const listeners = new Set<() => void>();

const publish = (next: typeof current) => {
  current = next;
  listeners.forEach(listener => listener());
};

export const getAudioImport = () => current;
export const subscribeAudioImport = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export async function runAudioImport(files: readonly File[], target: PlaceTarget): Promise<PlacedClip[]> {
  if (!files.length) return [];
  if (current) {
    showWarning('Another audio import is still running.');
    return [];
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  publish({ fileName: files[0].name, index: 0, count: files.length, fraction: 0, cancel });
  try {
    return await importAudioFiles(files, target, {
      signal: controller.signal,
      onProgress: progress => publish({ ...progress, cancel }),
    });
  } finally {
    publish(null);
  }
}
