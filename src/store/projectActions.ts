import type { Effect, MidiNote } from '../types/project';
import { getProject } from './projectState';
import { notifyProjectChange } from './projectEvents';
import { createSimpleTiming, getBpm, getTimeSignature, getPpqn } from '../utils/midiTickUtils';
import { measureToTicksPure, ticksToSecondsPure, secondsToTicksPure, ticksToMeasurePure } from '../utils/midiTickUtils';
import { updateMidiPart } from './midiPartActions';
import { mapNoteHistory } from './history/noteHistory';
import { addPartLevelHistoryEntry, flushPendingHistory, type TimeSignatureAction } from './history/partHistory';
import { clearTimingCache } from '../domain/timing/timingCache';
import { getMeasureTicks, type SongRange } from '../domain/songRange';
import { readPitchBends } from '../domain/pitchBend';
import { getAudioClips, putAudioClip } from './actions/audioClipActions';

/**
 * 프로젝트 설정 관련 액션들
 * 
 * 이 모듈은 프로젝트 레벨 설정(BPM, 타임 시그니처, 마스터 볼륨/패닝, Export 범위 등)을 담당합니다.
 * P1 리팩토링의 일부로 projectStore.ts에서 분리되었습니다.
 */

/**
 * 프로젝트의 BPM을 업데이트합니다.
 * 
 * @param bpm - 새로운 BPM 값 (Beats Per Minute)
 * 
 * @remarks
 * timing.tempoMap[0]을 업데이트합니다.
 * 파트 수와 관계없이 bpm 이벤트 하나를 발행합니다.
 */
export const updateBpm = (bpm: number): void => {
  const project = getProject();
  
  // timing 필드 초기화 (없으면 생성)
  if (!project.timing) {
    const timeSignature = getTimeSignature(project);
    project.timing = createSimpleTiming(bpm, timeSignature);
  } else {
    // tempoMap[0] 업데이트 (tick=0의 템포 이벤트)
    if (project.timing.tempoMap.length === 0) {
      project.timing.tempoMap.push({ tick: 0, mpqn: 60000000 / bpm });
    } else {
      project.timing.tempoMap[0].mpqn = 60000000 / bpm;
    }
  }
  
  // BPM 변경 시 시간 변환 캐시 클리어 (템포맵 변경됨)
  clearTimingCache();
  
  // tick 데이터는 그대로이므로 구독자는 bpm 이벤트 하나로 초 단위 값을 다시 계산한다.
  notifyProjectChange({ type: 'bpm' as const, bpm });
};

/**
 * 프로젝트의 타임 시그니처를 업데이트합니다.
 * 
 * @param timeSignature - 새로운 타임 시그니처 [beatsPerMeasure, beatUnit]
 * 
 * @remarks
 * timing.timeSigMap[0]을 업데이트합니다.
 * 타임 시그니처 변경 시 모든 MIDI 파트의 위치를 마디 위치 기준으로 재조정합니다.
 */
export const updateTimeSignature = (timeSignature: [number, number]): void => {
  const project = getProject();
  const previous = getTimeSignature(project);
  const changed = previous[0] !== timeSignature[0] || previous[1] !== timeSignature[1];

  if (!changed) {
    setMeter(timeSignature);
    notifyProjectChange({ type: 'timeSignature' as const, timeSignature });
    return;
  }

  flushPendingHistory();
  const action: TimeSignatureAction = {
    type: 'timeSignature',
    from: [previous[0], previous[1]],
    to: [timeSignature[0], timeSignature[1]],
    originals: { objects: new WeakMap(), values: new Map() },
  };
  applyTimeSignatureChange(action);
  addPartLevelHistoryEntry(action);
};

/** tick=0의 박자 이벤트를 바꾼다. */
function setMeter([num, den]: [number, number]): void {
  const project = getProject();
  const [oldNum, oldDen] = getTimeSignature(project);
  if (!project.timing) {
    project.timing = createSimpleTiming(getBpm(project), [num, den]);
  } else if (project.timing.timeSigMap.length === 0) {
    project.timing.timeSigMap.push({ tick: 0, num, den });
  } else {
    project.timing.timeSigMap[0].num = num;
    project.timing.timeSigMap[0].den = den;
  }
  if (oldNum !== num || oldDen !== den) clearTimingCache();
}

/**
 * 마디 위치를 유지하도록 파트, 노트, 페달, 노트 히스토리를 새 박자의 tick으로 옮긴다.
 * 파트마다 update 이벤트 하나만 보낸다.
 */
export function applyTimeSignatureChange(action: TimeSignatureAction, undo = false): void {
  const project = getProject();
  const ppqn = getPpqn(project);
  const signature = undo ? action.from : action.to;
  const source = undo ? action.to : action.from;
  const { objects, values } = action.originals;
  const tick = (value: number) => measureToTicksPure(
    ticksToMeasurePure(value, 0, source, ppqn).measureStart, 0, signature, ppqn).startTick;
  const length = (value: number) => Math.max(1, tick(value));

  function convert<T extends object>(item: T, scale: (item: T) => T): T {
    if (undo) {
      const original = objects.get(item) ?? values.get(JSON.stringify(item));
      return original ? { ...original } as T : scale(item);
    }
    const next = scale(item);
    objects.set(next, item);
    values.set(JSON.stringify(next), item);
    return next;
  }
  function note<T extends Partial<MidiNote>>(item: T): T {
    return convert(item, value => ({
      ...value,
      ...(value.startTick === undefined ? {} : { startTick: tick(value.startTick) }),
      ...(value.durationTicks === undefined ? {} : { durationTicks: length(value.durationTicks) }),
    }));
  }

  setMeter(signature);
  for (const part of [...project.midiParts]) {
    const { startTick, durationTicks } = convert(
      { id: part.id, startTick: part.startTick, durationTicks: part.durationTicks },
      value => ({ ...value, startTick: tick(value.startTick), durationTicks: length(value.durationTicks) }),
    );
    mapNoteHistory(part.id, note);
    updateMidiPart(part.id, {
      startTick,
      durationTicks,
      notes: part.notes.map(note),
      ...(part.controlChanges && {
        controlChanges: part.controlChanges.map(cc => convert(cc, value => ({ ...value, tick: tick(value.tick) }))),
      }),
      ...(part.pitchBends && {
        pitchBends: readPitchBends(part).map(bend => convert(bend, value => ({ ...value, tick: tick(value.tick) }))),
      }),
    }, true);
  }
  // 오디오 조각은 시작 위치만 옮기고 길이는 그대로입니다.
  for (const clip of getAudioClips()) {
    const { startTick } = convert(
      { id: clip.id, startTick: clip.startTick }, value => ({ ...value, startTick: tick(value.startTick) }),
    );
    putAudioClip({ ...clip, startTick });
  }
  notifyProjectChange({ type: 'timeSignature' as const, timeSignature: signature });
}

/**
 * 마스터 볼륨을 업데이트합니다.
 * 
 * @param volume - 새로운 마스터 볼륨 값 (0.0 ~ 1.0)
 */
export const updateMasterVolume = (volume: number): void => {
  const project = getProject();
  project.masterVolume = volume;
  notifyProjectChange({ type: 'master' as const, changes: { volume } });
};

/**
 * 마스터 패닝을 업데이트합니다.
 * 
 * @param pan - 새로운 마스터 패닝 값 (-1.0 ~ 1.0)
 */
export const updateMasterPan = (pan: number): void => {
  const project = getProject();
  project.masterPan = pan;
  notifyProjectChange({ type: 'master' as const, changes: { pan } });
};

export function setMasterEffects(effects: Effect[]): void {
  getProject().masterEffects = effects;
  notifyProjectChange({ type: 'master', changes: { effects } });
}


/**
 * 마스터에 이펙터 추가
 */
export const addEffectToMaster = (effect: Effect): void => {
  const project = getProject();
  if (!project.masterEffects) {
    project.masterEffects = [];
  }
  project.masterEffects.push(effect);
  notifyProjectChange({ type: 'master' as const, changes: { effects: project.masterEffects } });
};

/**
 * 마스터에서 이펙터 제거
 */
export const removeEffectFromMaster = (effectIndex: number): void => {
  const project = getProject();
  if (project.masterEffects && effectIndex >= 0 && effectIndex < project.masterEffects.length) {
    project.masterEffects.splice(effectIndex, 1);
    notifyProjectChange({ type: 'master' as const, changes: { effects: project.masterEffects } });
  }
};

/**
 * 마스터의 이펙터 업데이트
 */
export const updateEffectInMaster = (effectIndex: number, updates: Partial<Effect>): void => {
  const project = getProject();
  if (project.masterEffects && effectIndex >= 0 && effectIndex < project.masterEffects.length) {
    Object.assign(project.masterEffects[effectIndex], updates);
    notifyProjectChange({ type: 'master' as const, changes: { effects: project.masterEffects } });
  }
};

/**
 * 마스터의 이펙터 순서 변경
 */
export const reorderEffectsInMaster = (fromIndex: number, toIndex: number): void => {
  const project = getProject();
  if (project.masterEffects && fromIndex >= 0 && fromIndex < project.masterEffects.length && toIndex >= 0 && toIndex < project.masterEffects.length) {
    const [movedEffect] = project.masterEffects.splice(fromIndex, 1);
    project.masterEffects.splice(toIndex, 0, movedEffect);
    notifyProjectChange({ type: 'master' as const, changes: { effects: project.masterEffects } });
  }
};

/**
 * 마디 기반 정보를 시간(초)으로 변환합니다.
 * 내부적으로 Tick 변환을 사용합니다 (SMF 표준 정합, 호환성 레이어).
 */
export const measureToTime = (measureStart: number, measureDuration: number, _bpm: number, _timeSignature: [number, number]): { startTime: number; duration: number } => {
  const project = getProject();
  const timeSignature = getTimeSignature(project);
  const ppqn = getPpqn(project);
  const { startTick, durationTicks } = measureToTicksPure(measureStart, measureDuration, timeSignature, ppqn);
  const tempoMap = project.timing?.tempoMap ?? [];
  return ticksToSecondsPure(startTick, durationTicks, tempoMap, timeSignature, ppqn);
};

/**
 * 시간(초)을 마디 기반 정보로 변환합니다.
 * 내부적으로 Tick 변환을 사용합니다 (SMF 표준 정합, 호환성 레이어).
 */
export const timeToMeasure = (startTime: number, duration: number, _bpm: number, _timeSignature: [number, number]): { measureStart: number; measureDuration: number } => {
  const project = getProject();
  const timeSignature = getTimeSignature(project);
  const ppqn = getPpqn(project);
  const tempoMap = project.timing?.tempoMap ?? [];
  const { startTick, durationTicks } = secondsToTicksPure(startTime, duration, tempoMap, timeSignature, ppqn);
  return ticksToMeasurePure(startTick, durationTicks, timeSignature, ppqn);
};

/**
 * Export 범위(로케이터)를 설정합니다 (마디 기준).
 * 
 * @param measureStart - 시작 마디 위치 (null이면 범위 해제)
 * @param measureEnd - 끝 마디 위치 (null이면 범위 해제)
 */
export const setExportRangeMeasure = (measureStart: number | null, measureEnd: number | null): void => {
  const project = getProject();
  project.exportRangeMeasureStart = measureStart;
  project.exportRangeMeasureEnd = measureEnd;
  notifyProjectChange({ type: 'locator' });
};

/** 반복과 부분 내보내기에 쓰는 범위를 tick으로 설정합니다. null이면 없앱니다. */
export const setSongRange = (range: SongRange | null): void => {
  const measureTicks = getMeasureTicks(getProject());
  setExportRangeMeasure(
    range ? range.startTick / measureTicks : null,
    range ? range.endTick / measureTicks : null,
  );
};

/**
 * Export 범위(로케이터)를 가져옵니다 (마디 기준).
 * 
 * @returns Export 범위 { measureStart, measureEnd } (null이면 범위 미설정)
 */
export const getExportRangeMeasure = (): { measureStart: number | null; measureEnd: number | null } => {
  const project = getProject();
  return {
    measureStart: project.exportRangeMeasureStart ?? null,
    measureEnd: project.exportRangeMeasureEnd ?? null,
  };
};

