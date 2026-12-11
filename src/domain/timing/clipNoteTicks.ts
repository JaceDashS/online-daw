/** Intersect a signed, part-relative note span with its owning clip. */
export function clipNoteTicks(start: number, length: number, partLength: number) {
  const startTick = Math.max(0, start);
  const endTick = Math.min(partLength, start + length);
  return endTick > startTick ? { startTick, durationTicks: endTick - startTick } : null;
}
