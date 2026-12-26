import type React from 'react';
import { runAudioImport } from '../../core/sounds/audioImportRun';
import { isImportableAudio } from '../../core/sounds/importAudio';
import type { PlacedClip } from '../../core/sounds/placeSounds';
import { secondsToClipTick } from '../../domain/audio/audioClips';
import { getProject } from '../../store/projectState';
import { showWarning } from '../../utils/toastStore';

interface AudioFileDropOptions {
  contentRef: React.RefObject<HTMLDivElement | null>;
  pixelsPerSecond: number;
  snap?: (seconds: number) => number;
  onPlaced: (clips: PlacedClip[]) => void;
}

const hasFiles = (event: React.DragEvent) => event.dataTransfer.types.includes('Files');

/** 어레인지 화면에 끌어 놓은 오디오 파일을 가져옵니다. 오디오 트랙 위면 그 트랙에 놓습니다. */
export function useAudioFileDrop({ contentRef, pixelsPerSecond, snap, onPlaced }: AudioFileDropOptions) {
  return {
    onDragOver: (event: React.DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    },
    onDrop: (event: React.DragEvent) => {
      const rect = contentRef.current?.getBoundingClientRect();
      if (!hasFiles(event) || !rect) return;
      event.preventDefault();
      const files = [...event.dataTransfer.files];
      const audio = files.filter(isImportableAudio);
      if (audio.length < files.length) showWarning('Only audio files (WAV, MP3, OGG, FLAC, M4A) can be dropped here.');
      const lane = (event.target as Element).closest<HTMLElement>('[data-lane-track-id]');
      let seconds = Math.max(0, (event.clientX - rect.left) / pixelsPerSecond);
      if (snap) seconds = snap(seconds);
      void runAudioImport(audio, {
        trackId: lane?.dataset.laneTrackId, startTick: secondsToClipTick(getProject(), seconds),
      }).then(onPlaced);
    },
  };
}
