import React, { useSyncExternalStore } from 'react';
import styles from './MidiEditor.module.css';
import { findLaneByPitch } from './MidiEditorCalculations';
import type { LanePosition } from './NoteLayer';
import type { PartTimeMapper } from '../../domain/timing/partTimeMapper';
import type { MidiPart } from '../../types/project';
import { midiRecorder } from '../../core/midi-input/midiSession';

interface RecordingNotesProps {
  part: MidiPart;
  mapper: PartTimeMapper;
  lanes: LanePosition[];
  pixelsPerSecond: number;
}

/** 열어 둔 파트의 트랙을 녹음하는 동안, 저장 전의 노트를 보여 준다. */
export const RecordingNotes: React.FC<RecordingNotesProps> = ({ part, mapper, lanes, pixelsPerSecond }) => {
  const draft = useSyncExternalStore(midiRecorder.subscribe, midiRecorder.getDraft, midiRecorder.getDraft);
  if (draft?.trackId !== part.trackId) return null;
  return (
    <>
      {draft.notes.map((note, index) => {
        const lane = findLaneByPitch(lanes, note.note);
        const startTick = note.startTick - part.startTick;
        if (!lane || startTick < 0) return null;
        const { startTime, duration } = mapper.rangeToLocal(startTick, note.durationTicks);
        return (
          <div
            key={index}
            className={styles.recordingNote}
            data-recording-note={note.note}
            style={{
              left: `${startTime * pixelsPerSecond}px`,
              width: `${duration * pixelsPerSecond}px`,
              top: `${lane.top}%`,
              height: `${lane.height}%`,
            }}
          />
        );
      })}
    </>
  );
};
