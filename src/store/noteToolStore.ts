import { useSyncExternalStore } from 'react';

/** 「New notes」の長さの選択肢。'last'は最後に使った長さです。 */
export const NOTE_LENGTHS = ['1/4', '1/8', '1/16', '1/32', 'last'] as const;
export type NoteLength = typeof NOTE_LENGTHS[number];

export interface NoteTool {
  drawTool: boolean;
  noteLength: NoteLength;
  /** 마지막으로 쓴 노트 길이를 4분음표 단위로 둡니다. 프로젝트마다 PPQN이 다를 수 있습니다. */
  lastQuarters: number;
}

let tool: NoteTool = { drawTool: false, noteLength: '1/4', lastQuarters: 1 };
const listeners = new Set<() => void>();

function update(changes: Partial<NoteTool>): void {
  if (Object.entries(changes).every(([key, value]) => tool[key as keyof NoteTool] === value)) return;
  tool = { ...tool, ...changes };
  listeners.forEach(listener => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const getNoteTool = (): NoteTool => tool;
export const useNoteTool = (): NoteTool => useSyncExternalStore(subscribe, getNoteTool, getNoteTool);
export const setDrawTool = (drawTool: boolean): void => update({ drawTool });
export const setNoteLength = (noteLength: NoteLength): void => update({ noteLength });

export const rememberNoteLength = (durationTicks: number, ppqn: number): void => {
  if (durationTicks > 0 && ppqn > 0) update({ lastQuarters: durationTicks / ppqn });
};

export function noteLengthTicks({ noteLength, lastQuarters }: Pick<NoteTool, 'noteLength' | 'lastQuarters'>, ppqn: number): number {
  const quarters = noteLength === 'last' ? lastQuarters : 4 / Number(noteLength.slice(2));
  return Math.max(1, Math.round(quarters * ppqn));
}
