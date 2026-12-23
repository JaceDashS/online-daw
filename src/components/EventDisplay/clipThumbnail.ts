import type { PartTimeMapper } from '../../domain/timing/partTimeMapper';

/** Project a clip and its clipped note ranges into the same viewport as the arrangement. */
export function createClipThumbnail(mapper: PartTimeMapper, durationTicks: number, viewStart: number, viewEnd: number) {
  const startTime = mapper.partStartSeconds;
  const duration = mapper.tickToLocal(durationTicks);
  const intersects = (start: number, end: number) => viewEnd <= viewStart || (start <= viewEnd && end >= viewStart);
  return {
    startTime, duration, visible: intersects(startTime, startTime + duration),
    note(startTick: number, length: number) {
      if (duration <= 0) return null;
      const left = Math.max(0, startTick);
      const right = Math.min(durationTicks, startTick + length);
      if (left >= right) return null;
      const span = mapper.rangeToLocal(left, right - left);
      const absolute = startTime + span.startTime;
      if (!intersects(absolute, absolute + span.duration)) return null;
      return { noteX: span.startTime / duration * 100, noteWidth: Math.max(1, span.duration / duration * 100) };
    },
  };
}

/** 음높이 범위와, 제자리 수정까지 잡아내는 내용 서명을 한 번의 순회로 구한다. */
export function summarizeClipNotes(notes: ReadonlyArray<{ note: number; startTick: number; durationTicks: number }>) {
  let min = Infinity;
  let max = -Infinity;
  let signature = notes.length;
  for (const { note, startTick, durationTicks } of notes) {
    if (note < min) min = note;
    if (note > max) max = note;
    signature = Math.imul(signature ^ note, 16777619);
    signature = Math.imul(signature ^ startTick, 16777619);
    signature = Math.imul(signature ^ durationTicks, 16777619);
  }
  return { min, max, signature };
}

/**
 * 화면에 보이는 파트 내부 틱 범위. 스크롤할 때마다 다시 그리지 않도록 16박 단위로 넓힌다.
 */
export function visibleClipTicks(mapper: PartTimeMapper, durationTicks: number, viewStart: number, viewEnd: number, ppqn: number) {
  if (viewEnd <= viewStart) return { fromTick: 0, toTick: durationTicks };
  const chunk = ppqn * 16;
  const tickAt = (time: number) => mapper.localToTick(Math.max(0, time - mapper.partStartSeconds));
  return {
    fromTick: Math.min(durationTicks, Math.floor(tickAt(viewStart) / chunk) * chunk),
    toTick: Math.min(durationTicks, Math.ceil(tickAt(viewEnd) / chunk) * chunk),
  };
}
