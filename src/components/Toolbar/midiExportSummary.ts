import { exportProjectToSmf } from '../../core/midi/MidiExporter';
import { getMeasureTicks, songRangeBars, type SongRange } from '../../domain/songRange';
import type { Project } from '../../types/project';

export interface MidiExportSummary {
  notes: number;
  /** 1부터 세는 마디. 내보낼 음표가 없는 곡 전체는 null */
  bars: { first: number; last: number } | null;
}

/** 실제 내보내기 결과를 세어, 저장 창에 쓸 마디와 음표 수를 만듭니다. */
export function summarizeMidiExport(project: Project, range: SongRange | null): MidiExportSummary {
  const smf = exportProjectToSmf(project, range?.startTick, range?.endTick);
  let notes = 0;
  let lastTick = 0;
  for (const track of smf.tracks) {
    let tick = 0;
    for (const event of track.events) {
      tick += event.deltaTime;
      if (event.type === 'NoteOn') notes += 1;
      if (event.type === 'NoteOff') lastTick = Math.max(lastTick, tick);
    }
  }
  if (range) return { notes, bars: songRangeBars(project, range) };
  return { notes, bars: notes ? { first: 1, last: Math.ceil(lastTick / getMeasureTicks(project)) } : null };
}
