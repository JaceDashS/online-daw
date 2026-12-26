/**
 * 어레인지 화면에서 파트가 보이도록 스크롤한다. 가로는 타임라인 스크롤바가 위치를 정하므로
 * scrollIntoView를 쓰지 않는다. 새 파트가 그려지고 전체 폭이 늘어난 뒤에 실행한다.
 */
export function revealInTimeline(partId: string, startSeconds: number, pixelsPerSecond: number): void {
  const margin = 40;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const scrollbar = document.getElementById('timeline-scrollbar');
    if (scrollbar) {
      const x = startSeconds * pixelsPerSecond;
      if (x < scrollbar.scrollLeft || x > scrollbar.scrollLeft + scrollbar.clientWidth - margin) {
        scrollbar.scrollLeft = Math.max(0, x - margin);
      }
    }
    requestAnimationFrame(() => {
      const id = CSS.escape(partId);
      const part = document.querySelector(`[data-part-id="${id}"], [data-clip-id="${id}"]`);
      let container = part?.parentElement ?? null;
      while (container && !/auto|scroll/.test(getComputedStyle(container).overflowY)) container = container.parentElement;
      if (!part || !container) return;
      const rect = part.getBoundingClientRect();
      const view = container.getBoundingClientRect();
      if (rect.top < view.top) container.scrollTop -= view.top - rect.top;
      else if (rect.bottom > view.bottom) container.scrollTop += rect.bottom - view.bottom;
    });
  }));
}
