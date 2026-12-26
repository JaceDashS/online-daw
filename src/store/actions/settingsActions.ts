import { isAudioBufferSize, readAudioBufferSize, readSettings } from '../../domain/projectSettings';
import { notifyProjectChange } from '../projectEvents';
import { getProject } from '../projectState';

/** 곡의 버퍼 크기를 바꿉니다. 편집 히스토리에는 넣지 않습니다. */
export function setAudioBufferSize(size: number): void {
  const project = getProject();
  if (!isAudioBufferSize(size) || size === readAudioBufferSize(project)) return;
  project.settings = { ...readSettings(project), audioBufferSize: size };
  notifyProjectChange({ type: 'settings' });
}
