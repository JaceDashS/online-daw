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
