/**
 * 프로젝트 이벤트에서 사용자의 편집만 골라냅니다.
 */
import { getDocumentGeneration, getProject, isReplacingProject } from '../../store/projectState';
import {
  subscribeToMidiNoteChanges,
  subscribeToMidiPartChanges,
  subscribeToProjectChanges,
  subscribeToTrackChanges,
} from '../../store/projectEvents';
import type { Project } from '../../types/project';

export interface ChangeDetectorOptions {
  onEdit(): void;
  onReplace(project: Project): void;
  /** 협업 게스트의 화면은 호스트의 프로젝트입니다. */
  isGuest(): boolean;
  /** 파티타임 애니메이션처럼 사용자가 아닌 코드가 믹서 값을 움직이는 중인지 */
  isMixerAnimating(): boolean;
}

export interface ChangeDetector {
  /** 앱이 스스로 채우는 내용(데모 곡)은 편집으로 세지 않습니다. */
  runWithoutEdits(work: () => void): void;
  dispose(): void;
}

const tempoKey = (project: Project) => JSON.stringify(project.timing?.tempoMap[0] ?? null);
const meterKey = (project: Project) => JSON.stringify(project.timing?.timeSigMap[0] ?? null);
const mixerOnly = (changes: object) => Object.keys(changes).length > 0
  && Object.keys(changes).every(key => key === 'volume' || key === 'pan');

export function detectProjectChanges({ onEdit, onReplace, isGuest, isMixerAnimating }: ChangeDetectorOptions): ChangeDetector {
  let generation = getDocumentGeneration();
  let tempo = tempoKey(getProject());
  let meter = meterKey(getProject());
  let muted = 0;

  const edit = () => {
    if (muted === 0 && !isReplacingProject() && !isGuest()) onEdit();
  };
  const unsubscribers = [
    subscribeToProjectChanges((event) => {
      if (event.type === 'locator') return;
      // 값이 같은 템포·박자 알림은 편집이 아닙니다.
      const nextTempo = tempoKey(getProject());
      const nextMeter = meterKey(getProject());
      const sameTiming = (event.type === 'bpm' && nextTempo === tempo)
        || (event.type === 'timeSignature' && nextMeter === meter);
      tempo = nextTempo;
      meter = nextMeter;
      if (event.type === 'replace' && generation !== getDocumentGeneration()) {
        generation = getDocumentGeneration();
        onReplace(getProject());
        return;
      }
      if (sameTiming) return;
      if (event.type === 'master' && isMixerAnimating() && mixerOnly(event.changes)) return;
      edit();
    }),
    subscribeToTrackChanges((event) => {
      if (event.type === 'update' && isMixerAnimating() && mixerOnly(event.changes)) return;
      edit();
    }),
    subscribeToMidiPartChanges(edit),
    subscribeToMidiNoteChanges(edit),
  ];

  return {
    runWithoutEdits(work) {
      muted++;
      try {
        work();
      } finally {
        muted--;
      }
    },
    dispose() {
      unsubscribers.forEach(unsubscribe => unsubscribe());
    },
  };
}
