/**
 * 화면의 오디오 가져오기 진입점(파일 메뉴, 트랙, 끌어 놓기)이 함께 쓰는 동작입니다.
 */
import { runAudioImport } from '../core/sounds/audioImportRun';
import { AUDIO_FILE_ACCEPT } from '../core/sounds/importAudio';
import type { PlaceTarget, PlacedClip } from '../core/sounds/placeSounds';
import { secondsToClipTick } from '../domain/audio/audioClips';
import { getProject } from '../store/projectState';
import { getPlaybackTime } from '../utils/playbackTimeStore';

function chooseFiles(): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = AUDIO_FILE_ACCEPT;
    input.multiple = true;
    input.style.display = 'none';
    input.dataset.audioInput = '';
    const done = () => {
      resolve([...input.files ?? []]);
      input.remove();
    };
    input.addEventListener('change', done);
    input.addEventListener('cancel', done);
    // 화면에 붙어 있어야 고르기 전에 수거되지 않습니다.
    document.body.appendChild(input);
    input.click();
  });
}

/** 파일을 골라 재생 위치에 놓습니다. */
export async function chooseAndImportAudio(
  trackId: string | null, onPlaced: (clips: PlacedClip[]) => void = () => {},
): Promise<void> {
  // 고르는 창이 떠 있는 동안에도 재생은 이어지므로, 누른 순간에 보이던 재생 위치를 씁니다.
  const seconds = getPlaybackTime();
  const files = await chooseFiles();
  const target: PlaceTarget = { trackId, startTick: secondsToClipTick(getProject(), seconds) };
  onPlaced(await runAudioImport(files, target));
}
