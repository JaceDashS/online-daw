import React, { useSyncExternalStore } from 'react';
import styles from './EventDisplay.module.css';
import { ClipNotes } from './ClipNotes';
import { summarizeClipNotes } from './clipThumbnail';
import { createPartTimeMapper } from '../../domain/timing/partTimeMapper';
import { midiRecorder } from '../../core/midi-input/midiSession';
import type { TempoEvent } from '../../types/project';

interface RecordingClipProps {
  trackId: string;
  height: number;
  pixelsPerSecond: number;
  tempoMap: TempoEvent[];
  timeSignature: [number, number];
  ppqn: number;
}

/** 녹음 중인 노트를 저장 전에 보여 준다. 녹음의 갱신은 이 상자만 다시 그린다. */
export const RecordingClip: React.FC<RecordingClipProps> = ({ trackId, height, pixelsPerSecond, tempoMap, timeSignature, ppqn }) => {
  const draft = useSyncExternalStore(midiRecorder.subscribe, midiRecorder.getDraft, midiRecorder.getDraft);
  if (draft?.trackId !== trackId || draft.notes.length === 0) return null;
  const startTick = draft.notes.reduce((min, note) => Math.min(min, note.startTick), Infinity);
  const durationTicks = draft.notes.reduce((max, note) => Math.max(max, note.startTick + note.durationTicks), 0) - startTick;
  const mapper = createPartTimeMapper(tempoMap, timeSignature, ppqn, startTick);
  const notes = draft.notes.map(note => ({ ...note, startTick: note.startTick - startTick }));
  const { min, max, signature } = summarizeClipNotes(notes);
  return (
    <div
      className={styles.recordingClip}
      data-recording-clip
      style={{
        left: `${mapper.partStartSeconds * pixelsPerSecond}px`,
        width: `${mapper.tickToLocal(durationTicks) * pixelsPerSecond}px`,
        height: `${height}px`,
      }}
    >
      <ClipNotes
        notes={notes} signature={signature} minNote={min} maxNote={max} height={height}
        partStartTick={startTick} durationTicks={durationTicks} noteOffset={0} fromTick={0} toTick={durationTicks}
        tempoMap={tempoMap} tempoKey="" beatsPerMeasure={timeSignature[0]} beatUnit={timeSignature[1]} ppqn={ppqn}
      />
    </div>
  );
};
