import React from 'react';
import styles from './EventDisplay.module.css';
import { createPartTimeMapper } from '../../domain/timing/partTimeMapper';
import { createClipThumbnail } from './clipThumbnail';
import type { MidiNote, TempoEvent } from '../../types/project';

interface ClipNotesProps {
  notes: MidiNote[];
  /** 노트 배열은 제자리에서 수정되므로 내용 변화를 이 값으로 알린다. */
  signature: number;
  minNote: number;
  maxNote: number;
  height: number;
  partStartTick: number;
  durationTicks: number;
  noteOffset: number;
  fromTick: number;
  toTick: number;
  tempoMap: TempoEvent[];
  tempoKey: string;
  beatsPerMeasure: number;
  beatUnit: number;
  ppqn: number;
}

/**
 * 클립 안의 노트 미리보기. 스크롤과 드래그 중에 바뀌지 않은 클립은 다시 그리지 않는다.
 */
export const ClipNotes = React.memo(function ClipNotes({
  notes, minNote, maxNote, height, partStartTick, durationTicks, noteOffset, fromTick, toTick,
  tempoMap, beatsPerMeasure, beatUnit, ppqn,
}: ClipNotesProps) {
  const mapper = createPartTimeMapper(tempoMap, [beatsPerMeasure, beatUnit], ppqn, partStartTick);
  const thumbnail = createClipThumbnail(mapper, durationTicks, 0, 0);
  const noteRange = maxNote - minNote + 1;
  const noteHeight = Math.max(1, height / (noteRange + 1));
  return (
    <div className={styles.clipNotesPreview}>
      {notes.map((note, index) => {
        const start = note.startTick + noteOffset;
        if (start >= toTick || start + note.durationTicks <= fromTick) return null;
        const geometry = thumbnail.note(start, note.durationTicks);
        if (!geometry) return null;
        return (
          <div
            key={index}
            className={styles.clipNote}
            style={{
              left: `${geometry.noteX}%`,
              top: `${(maxNote - note.note) / noteRange * (height - 4) + 2}px`,
              width: `${geometry.noteWidth}%`,
              height: `${noteHeight}px`,
            }}
          />
        );
      })}
    </div>
  );
});
